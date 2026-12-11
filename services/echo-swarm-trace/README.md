# Echo Swarm trace reader

This independent, read-only Linux service runs as the owner of the worker state files.
It does not invoke the worker or import its code. The certified worker and app stay unchanged.
Prime, not this service, maps sessions to authorized run IDs. Never expose the loopback
port, bearer credential, index, or raw state files to a browser. Never grant access
to a historical run by ID alone.

## Deployment contract

Use an approved release and deployment script. Record the prior service unit, script,
configuration references, checksums, enablement state, and rollback location first.
The reviewed service unit expects a root-controlled script at
`/opt/echo-swarm-trace/trace_service.py`, a root-only environment file at
`/etc/echo/swarm-trace.env`, and a verified free loopback port in
`ECHO_SWARM_TRACE_PORT`. Supply a high-entropy 32–256 character printable ASCII
`ECHO_SWARM_TRACE_TOKEN` through the approved secret manager to this service and
the Prime server only. Do not log headers. No default port or token is assumed.

Authenticate each GET with the service bearer. `/runs` contains metadata only;
`/runs/run_<32 lowercase hex>` returns an allowlisted snapshot of the matching
owner-only regular file. `/events` below that run emits a named `trace` event with
the same JSON snapshot when it changes, polling at one second and sending a
comment every ten idle seconds. Consumers must reconnect through Prime following
a transient read failure or the 15-minute stream ceiling. Terminal snapshots close
the stream. All timestamps are epoch seconds. Costs are reservations, not invoices.

Before cutover, verify missing credentials are denied, owner/member isolation through
Prime, and receipt of a terminal trace. Confirm neither the worker nor Workspace
was restarted. For rollback, disable Prime's HUD routes first; restore prior script,
unit, and environment references and prior enablement through the approved release
path. For a first install stop and disable only the new trace unit. Confirm existing
Prime routes remain available and the certified units are unchanged.

## Replays

Both fixtures were derived on FORGE from the specified files only after verifying
their SHA-256 digests. Only numeric telemetry, constrained seat/model metadata and
structural relationships were transferred. Private text, prompts, actual responses,
credentials, context, memory, tool output and error descriptions were not copied.
Call and cluster IDs and text labels are replacements. A missing third canary
verdict remains missing. Do not cite these replay labels as model output or
treat them as authenticated production acceptance. Keep fixtures out of live state.

| Run | Calls | Original SHA-256 |
|---|---:|---|
| run_1e8ba7dc0284491594f0ef0c24ab3ef0 | 67 | 08d68881765504e01e6baec2a09b9891db016b5cd942987aa28bd72b0c1fcd12 |
| run_2309803eeac9499b9b3b8c30611bbbaa | 70 | c3c806991de43e1e203b61c58652c978335085043391096b189715010b11607e |

On ANVIL, run `python3 -B -m unittest discover -s services/echo-swarm-trace`.
The tests use a temporary Linux directory and a randomized service credential.
