"""Loopback-only projection of Swarm run files. Prime enforces member ownership."""
import hmac
import json
import math
import os
from pathlib import Path
import re
import stat
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

RID = re.compile(r"run_[0-9a-f]{32}")
MAX_BYTES = 16 * 1024 * 1024
TERMINAL = {"completed", "failed", "cancelled", "canceled", "error", "aborted"}
SENSITIVE = re.compile(
    r"(?is)-----BEGIN [^-]*PRIVATE KEY-----.*?(?:-----END [^-]*PRIVATE KEY-----|$)"
    r"|(?:https?|wss?|file|ftp)://\S+|(?:localhost|[\w.-]+\.internal)(?::\d+)?"
    r"|(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?|[\w.+-]+@[\w.-]+\.[a-z]+"
    r"|(?:bearer\s+|(?:api[-_ ]?key|token|password|secret|authorization|cookie)\b[\"']?\s*[:=]\s*)[^\r\n]+"
    r"|(?:sk-|gh[pousr]_|github_pat_|AIza|AKIA|xox[baprs]-|eyJ)[\w./+=-]{8,}"
    r"|(?<!\w)[a-zA-Z0-9_+/=-]{40,}(?!\w)"
)


def records(value):
    return [r for r in value if isinstance(r, dict)][:1024] if isinstance(value, list) else []


def obj(value):
    return value if isinstance(value, dict) else {}


def project(data, run_id):
    """Select known leaves only; never return arbitrary nested worker data."""
    if not isinstance(data, dict) or data.get("run_id") != run_id:
        raise ValueError("Unexpected run")
    objective = data.get("objective")
    raw_prompts = [s for s in [objective, data.get("prompt")] if isinstance(s, str) and s.strip()]
    # Prose is redacted before prompts are withheld, so a prompt containing a URL or token no longer
    # matches its echo verbatim. Withhold each prompt in its raw and its redacted form, ignoring case
    # and spacing, since workers often re-capitalize or re-wrap the question they echo.
    prompts = list(dict.fromkeys(raw_prompts + [SENSITIVE.sub("[redacted]", p) for p in raw_prompts]))
    prompts = sorted((p for p in prompts if p.strip() and p != "[redacted]"), key=len, reverse=True)
    echoes = [re.compile(r"\s+".join(map(re.escape, p.split())), re.IGNORECASE) for p in prompts]

    prose = {"answer", "claim", "canonical_claim", "raw_output", "topic", "resolution",
             "reason_rejected", "majority_position", "supporting_claims", "opposing_claims",
             "supported_claims", "weak_claims", "unresolved", "evidence"}

    def clean(value, key):
        if isinstance(value, str):
            value = SENSITIVE.sub("[redacted]", value)
            if key in prose and value != "[redacted]":
                for echo in echoes:
                    value = echo.sub("[prompt withheld]", value)
            return value[:65536]
        if isinstance(value, (bool, int)) or isinstance(value, float) and math.isfinite(value):
            return value
        return None

    def pick(row, scalar, arrays=""):
        selected = {k: clean(row[k], k) for k in scalar.split() if k in row}
        for k in arrays.split():
            if isinstance(row.get(k), list):
                selected[k] = [clean(x, k) for x in row[k][:512] if isinstance(x, str)]
        return selected

    def rows(name, scalar, arrays="", parent=data):
        return [pick(r, scalar, arrays) for r in records(parent.get(name))]

    status = data.get("status")
    if not isinstance(status, str):
        raise ValueError("Invalid status")
    out = pick(data, "status created_at updated_at fusion_passes",
               "selected_seat_ids selected_trinity_ids")
    out.setdefault("selected_seat_ids", [])
    out.setdefault("selected_trinity_ids", [])
    out.update(run_id=run_id, done=status in TERMINAL,
               phase=clean(data.get("phase") or data.get("last_completed_phase") or status, "phase"))
    out["assignments"] = rows("assignments", "id model provider provider_family role")
    ledger = obj(data.get("execution_ledger"))
    out["execution_ledger"] = pick(ledger,
        "calls_started calls_completed calls_failed input_tokens_observed output_tokens_observed "
        "input_tokens_reserved output_tokens_reserved estimated_cost_usd_reserved started_at")
    out["execution_ledger"]["calls"] = rows("calls",
        "call_id phase seat_id provider model status error_type input_tokens_observed "
        "output_tokens_observed input_tokens_reserved output_tokens_reserved "
        "estimated_cost_usd_reserved started_at completed_at attempt", parent=ledger)
    providers = {c["provider"] for c in out["execution_ledger"]["calls"]
                 if isinstance(c.get("provider"), str)}
    out["execution_ledger"]["circuits"] = {
        key: pick(obj(value), "consecutive_failures last_error_type opened_at")
        for key, value in obj(ledger.get("circuits")).items()
        if key in providers and re.fullmatch(r"[a-z0-9_]{1,32}", key)
    }
    for name in ("first_pass", "retask_results", "critique_results", "verification_results"):
        out[name] = rows(name, "seat_id phase model role raw_output confidence latency_ms")
    finding = "finding_id claim confidence importance seat_id model role topic stance verified contradicted phase novelty"
    out["finding_bus"] = rows("finding_bus", finding, "evidence")
    out["claim_clusters"] = rows("claim_clusters",
        "cluster_id canonical_claim support_score refutation_score topic status",
        "supporting_finding_ids opposing_finding_ids neutral_finding_ids matching_finding_ids")
    out["contradictions"] = rows("contradictions", "topic resolution resolved",
        "supporting_claims opposing_claims supporting_seats opposing_seats")
    out["dissent"] = rows("dissent", "claim confidence majority_position reason_rejected topic vindicated",
                          "dissenting_seats")
    out["candidate"] = {"trinity_views": rows("trinity_views", "seat_id answer confidence",
        "supported_claims weak_claims unresolved", obj(data.get("candidate")))}
    result = obj(data.get("result"))
    out["result"] = pick(result, "answer confidence")
    out["result"]["major_findings"] = rows("major_findings", finding, "evidence", parent=result)
    out["result"]["coverage"] = pick(obj(result.get("coverage")), "", "provider_families")
    return out


def read_run(directory, rid):
    if not RID.fullmatch(rid):
        raise ValueError("Invalid run")
    fd = os.open(rid + ".json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    with os.fdopen(fd, "rb") as source:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                or info.st_nlink != 1 or info.st_mode & 0o077 or info.st_size > MAX_BYTES):
            raise ValueError("Unsafe trace file")
        raw = source.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("Oversize trace")
        return project(json.loads(raw), rid)


def encode(data):
    return json.dumps(data, separators=(",", ":"), allow_nan=False).encode()


BAD_RECORD = (ValueError, OSError, RecursionError, OverflowError)


class Handler(BaseHTTPRequestHandler):
    timeout = 10

    def log_message(self, *args):
        # Do not log run identifiers, query text or headers.
        pass

    def respond(self, status, data):
        body = encode(data)
        self.send_response(status)
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        headers = self.headers.get_all("Authorization", [])
        if len(headers) != 1 or not hmac.compare_digest(headers[0].encode(), self.server.auth):
            return self.respond(401, {"error": "Unauthorized"})
        if self.path == "/runs" or self.path.startswith("/runs?"):
            # Prime sends the caller's owned run ids; never open runs nobody asked for.
            query = re.fullmatch(r"/runs\?ids=(run_[0-9a-f]{32}(?:,run_[0-9a-f]{32}){0,511})", self.path)
            if not query:
                return self.respond(400, {"error": "Owned run ids required"})
            result = []
            for rid in dict.fromkeys(query[1].split(",")):
                try:
                    doc = read_run(self.server.directory, rid)
                except BAD_RECORD:
                    continue
                result.append({k: doc.get(k) for k in
                               ("run_id", "created_at", "updated_at", "status", "done")})
            return self.respond(200, {"runs": result})
        match = re.fullmatch(r"/runs/(run_[0-9a-f]{32})(/events)?", self.path)
        if not match:
            return self.respond(404, {"error": "Not found"})
        rid = match[1]
        try:
            doc = read_run(self.server.directory, rid)
        except BAD_RECORD:
            return self.respond(404, {"error": "Not found"})
        if not match[2]:
            return self.respond(200, doc)
        if not self.server.streams.acquire(blocking=False):
            return self.respond(503, {"error": "Stream capacity reached"})
        try:
            self.stream(rid, doc)
        except (OSError, TimeoutError):
            pass
        finally:
            self.server.streams.release()

    def stream(self, rid, doc):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "private, no-store, no-transform")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        last = None
        for tick in range(900):
            if tick:
                time.sleep(1)
                try:
                    doc = read_run(self.server.directory, rid)
                except BAD_RECORD:
                    return  # reconnect via Prime; never keep serving a removed file
            body = encode(doc)
            if body != last:
                self.wfile.write(b"event: trace\ndata: " + body + b"\n\n")
                last = body
            elif tick % 10 == 0:
                self.wfile.write(b": keepalive\n\n")
            self.wfile.flush()
            if doc["done"]:
                return


class Server(ThreadingHTTPServer):
    def server_close(self):
        super().server_close()
        if hasattr(self, "directory"):
            os.close(self.directory)
            del self.directory


def make_server(root, token, port):
    if not re.fullmatch(r"[\x21-\x7E]{32,256}", token):
        raise ValueError("Missing or invalid service token")
    path = Path(root)
    if path.absolute() != path.resolve(strict=True):
        raise ValueError("Trace directory must not traverse symlinks")
    server = Server(("127.0.0.1", port), Handler)
    try:
        server.directory = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
    except OSError:
        server.server_close()
        raise
    server.auth = ("Bearer " + token).encode()
    server.streams = threading.BoundedSemaphore(16)
    return server


if __name__ == "__main__":
    with make_server("/var/lib/echo/maximalist-reconstructed-v05",
                     os.environ.get("ECHO_SWARM_TRACE_TOKEN", ""),
                     int(os.environ["ECHO_SWARM_TRACE_PORT"])) as app:
        app.serve_forever()
