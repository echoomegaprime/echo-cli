/**
 * Boardroom participant adapters — one per AI CLI family.
 * Each adapter detects availability (binary probe + --version) and invokes
 * the CLI in its documented non-interactive mode.
 *
 * Prompt delivery (fix round 2026-12-18, from the first live proof on
 * QUENCH): proof 1 passed the prompt as a shell-concatenated argv element
 * on Windows, which mangled it — claude received only "You" (the first
 * word before a quote), and gemini/qwen died with usage errors. Prompts
 * therefore no longer travel through a shell command line:
 *   claude: `claude -p` with the full prompt on stdin (verified QUENCH
 *           2026-12-18: multi-line prompt with quotes, %, & and parens
 *           returned byte-exact).
 *   gemini: `gemini --skip-trust --allowed-mcp-server-names <sentinel>
 *           -p <directive>` with the full prompt on stdin (gemini appends
 *           stdin to the -p prompt). --skip-trust is required headless;
 *           the sentinel allowlist keeps the seat's ~44 configured MCP
 *           servers — several OAuth-gated — from blocking the turn on
 *           interactive auth prompts (verified QUENCH 2026-12-18).
 *   qwen:   same shape as gemini (-p is deprecated in qwen 0.29.3 in
 *           favour of a positional prompt, but -p still appends stdin;
 *           the MCP allowlist sentinel applies the same way).
 *   muse:   `muse exec --prompt-file <path>` — muse's documented
 *           prompt-file mode; the adapter writes the prompt to the room
 *           prompt dir (a data-drive location) and removes it after.
 *   codex:  `codex exec` with the prompt as argv, spawned WITHOUT a shell
 *           (the QUENCH binary is a real .exe; see detector note below).
 *   grok:   `grok -p` argv (grok.exe is a real binary, no shell; its
 *           prompt survived intact in proof 1).
 *   opencode (FORGE): `opencode run <prompt>` · copilot (FORGE):
 *   `copilot -p <prompt>` — documented, not help-verified.
 * Spawning uses a shell ONLY for Windows .cmd/.bat shims (which cannot be
 * exec'd directly); real .exe binaries are spawned shell-free so argv
 * quoting cannot corrupt the prompt.
 *
 * Codex on QUENCH is not on PATH and not in the npm shims — the seat runs
 * from the Codex desktop app. The detector therefore also checks, in
 * order: ~/.codex/.sandbox-bin/codex.exe (a full copy the app maintains;
 * --version verified from SSH 2026-12-18), %LOCALAPPDATA%\Programs\
 * OpenAI\Codex\bin\codex.exe (the app's bin — note: from an SSH session
 * this path can fail with "untrusted mount point", so it is probed and
 * skipped on failure), and the versioned WindowsApps package path
 * (app\resources\codex.exe).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Availability, CliFamily, ParticipantAdapter } from './types.js';
import { CLI_FAMILIES } from './types.js';

export type PromptVia = 'stdin' | 'prompt-file' | 'argv';

export interface CliSpec {
  family: CliFamily;
  /** Candidate binary names/paths, in probe order. */
  binaries: string[];
  versionArgs: string[];
  /** How the turn prompt reaches the CLI. */
  promptVia: PromptVia;
  /** argv when the prompt rides stdin (may carry a fixed directive). */
  stdinArgv?: string[];
  /** Build argv for prompt-as-argument delivery. */
  argv: (prompt: string) => string[];
  /** Build argv for prompt-file delivery. */
  promptFileArgv?: (path: string) => string[];
  verified: string;
}

const STDIN_DIRECTIVE = 'The complete prompt for this turn is provided on stdin. Follow it exactly.';
/** Sentinel MCP allowlist entry: matches no real server, so a seat's
 * configured MCP servers (several OAuth-gated) never block a headless turn. */
const NO_MCP = 'echo-boardroom-no-mcp';

function npmShims(bin: string): string[] {
  const out: string[] = [bin];
  const home = homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming');
    out.push(join(appData, 'npm', `${bin}.cmd`), join(appData, 'npm', bin));
  } else {
    out.push(join(home, '.npm-global', 'bin', bin), `/usr/local/bin/${bin}`, `/usr/bin/${bin}`);
  }
  return out;
}

/** Codex candidates: npm shims plus the Codex desktop app's launch paths. */
export function codexBinaryCandidates(): string[] {
  const base = npmShims('codex');
  if (process.platform !== 'win32') return base;
  const home = homedir();
  const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  const extra: string[] = [
    join(home, '.codex', '.sandbox-bin', 'codex.exe'),
    join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
  ];
  try {
    const root = 'C:\\Program Files\\WindowsApps';
    for (const d of readdirSync(root)) {
      if (/^OpenAI\.Codex_\d/.test(d)) extra.push(join(root, d, 'app', 'resources', 'codex.exe'));
    }
  } catch { /* WindowsApps is ACL-locked for some sessions; other candidates stand */ }
  return [...base, ...extra];
}

function grokBinaries(): string[] {
  const base = npmShims('grok');
  if (process.platform !== 'win32') return base;
  return [...base, join(homedir(), '.grok', 'bin', 'grok.exe')];
}

export const CLI_SPECS: Record<CliFamily, CliSpec> = {
  muse:     { family: 'muse',     binaries: npmShims('muse'),     versionArgs: ['--version'], promptVia: 'prompt-file', argv: p => ['exec', p], promptFileArgv: path => ['exec', '--prompt-file', path], verified: 'help-verified QUENCH 2026-12-18 (muse exec --prompt-file)' },
  claude:   { family: 'claude',   binaries: npmShims('claude'),   versionArgs: ['--version'], promptVia: 'stdin', stdinArgv: ['-p'], argv: p => ['-p', p], verified: 'stdin prompt verified QUENCH 2026-12-18 (claude -p < prompt)' },
  codex:    { family: 'codex',    binaries: codexBinaryCandidates(), versionArgs: ['--version'], promptVia: 'argv', argv: p => ['exec', '--skip-git-repo-check', '-s', 'read-only', p], verified: 'help-verified 2026-12-18 (codex exec); detector checks npm shims + Codex app paths (QUENCH sandbox-bin codex.exe --version OK)' },
  gemini:   { family: 'gemini',   binaries: npmShims('gemini'),   versionArgs: ['--version'], promptVia: 'stdin', stdinArgv: ['--skip-trust', '--allowed-mcp-server-names', NO_MCP, '-p', STDIN_DIRECTIVE], argv: p => ['--skip-trust', '--allowed-mcp-server-names', NO_MCP, '-p', p], verified: 'stdin prompt + --skip-trust + MCP allowlist verified QUENCH 2026-12-18 (gemini 0.69.0)' },
  grok:     { family: 'grok',     binaries: grokBinaries(),       versionArgs: ['--version'], promptVia: 'argv', argv: p => ['-p', p], verified: 'argv prompt verified live QUENCH 2026-12-18 (grok 1.0.96 spoke in proof 1)' },
  qwen:     { family: 'qwen',     binaries: npmShims('qwen'),     versionArgs: ['--version'], promptVia: 'stdin', stdinArgv: ['--allowed-mcp-server-names', NO_MCP, '-p', STDIN_DIRECTIVE], argv: p => ['--allowed-mcp-server-names', NO_MCP, '-p', p], verified: 'help-verified QUENCH 2026-12-18 (qwen 0.29.3: -p appends stdin; positional prompt is the non-deprecated form)' },
  opencode: { family: 'opencode', binaries: npmShims('opencode'), versionArgs: ['--version'], promptVia: 'argv', argv: p => ['run', p], verified: 'present on FORGE (/usr/bin/opencode, probed 2026-12-18); run mode documented, not help-verified' },
  copilot:  { family: 'copilot',  binaries: npmShims('copilot'),  versionArgs: ['--version'], promptVia: 'argv', argv: p => ['-p', p], verified: 'present on FORGE (/usr/bin/copilot, probed 2026-12-18); -p mode documented, not help-verified' },
};

const MAX_OUTPUT = 256_000;

function runCapture(bin: string, args: string[], opts: { timeoutMs: number; signal?: AbortSignal; input?: string }): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    // A shell is needed only to launch Windows .cmd/.bat shims; real .exe
    // binaries (and everything on POSIX) spawn shell-free so argv reaches
    // the process unmangled.
    const useShell = process.platform === 'win32' && !/\.exe$/i.test(bin);
    const child = spawn(bin, args, { shell: useShell, signal: opts.signal, stdio: [opts.input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = []; let size = 0;
    const errChunks: Buffer[] = []; let errSize = 0;
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs);
    child.stdout!.on('data', (d: Buffer) => { size += d.length; if (size <= MAX_OUTPUT) chunks.push(d); });
    child.stderr!.on('data', (d: Buffer) => { errSize += d.length; if (errSize <= 16_000) errChunks.push(d); });
    child.on('error', err => { clearTimeout(timer); rejectPromise(err); });
    child.on('close', code => { clearTimeout(timer); resolvePromise({ code, out: Buffer.concat(chunks).toString('utf8'), err: Buffer.concat(errChunks).toString('utf8') }); });
    if (opts.input !== undefined && child.stdin) {
      child.stdin.on('error', () => { /* child exited before reading stdin */ });
      child.stdin.end(opts.input);
    }
  });
}

export interface CliAdapterOptions {
  /** Directory for prompt files (prompt-file delivery). Should be a
   * data-drive/runtime location; defaults to ECHO_BOARDROOM_PROMPT_DIR
   * or the OS temp dir. */
  promptDir?: string;
}

export class CliAdapter implements ParticipantAdapter {
  readonly cli: CliFamily;
  private spec: CliSpec;
  private resolvedBin?: string;
  private promptDir?: string;
  constructor(family: CliFamily, spec: CliSpec = CLI_SPECS[family], opts: CliAdapterOptions = {}) {
    this.cli = family;
    this.spec = spec;
    this.promptDir = opts.promptDir || process.env.ECHO_BOARDROOM_PROMPT_DIR;
  }

  async availability(): Promise<Availability> {
    let lastFailure = '';
    for (const bin of this.spec.binaries) {
      if (bin.includes('/') || bin.includes('\\')) {
        if (!existsSync(bin)) { lastFailure = `${bin}: not present`; continue; }
      }
      try {
        const { code, out, err } = await runCapture(bin, this.spec.versionArgs, { timeoutMs: 15_000 });
        if (code === 0) { this.resolvedBin = bin; return { cli: this.cli, available: true, version: out.trim().split('\n')[0].slice(0, 120), detail: this.spec.verified }; }
        lastFailure = `${bin}: --version exited ${code}${err.trim() ? `: ${err.trim().split('\n')[0].slice(0, 160)}` : ''}`;
      } catch (e) { lastFailure = `${bin}: ${e instanceof Error ? e.message : String(e)}`; }
    }
    return { cli: this.cli, available: false, detail: `UNAVAILABLE: no working binary among ${this.spec.binaries.join(', ')}. Last failure: ${lastFailure || 'none probed'}` };
  }

  async speak(prompt: string, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<string> {
    const bin = this.resolvedBin || this.spec.binaries[0];
    const timeoutMs = opts.timeoutMs ?? 300_000;
    let result: { code: number | null; out: string; err: string };
    if (this.spec.promptVia === 'stdin' && this.spec.stdinArgv) {
      result = await runCapture(bin, this.spec.stdinArgv, { timeoutMs, signal: opts.signal, input: prompt });
    } else if (this.spec.promptVia === 'prompt-file' && this.spec.promptFileArgv) {
      const dir = this.promptDir || tmpdir();
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `boardroom-prompt-${this.cli}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
      writeFileSync(file, prompt, { mode: 0o600 });
      try {
        result = await runCapture(bin, this.spec.promptFileArgv(file), { timeoutMs, signal: opts.signal });
      } finally {
        try { rmSync(file, { force: true }); } catch { /* best effort */ }
      }
    } else {
      result = await runCapture(bin, this.spec.argv(prompt), { timeoutMs, signal: opts.signal });
    }
    const { code, out, err } = result;
    const text = out.trim();
    if (!text) {
      const tail = err.trim().split('\n').filter(Boolean).slice(-2).join(' ').replace(/(bearer|api[-_ ]?key|token)\s+\S+/gi, '$1 <redacted>').slice(0, 300);
      throw new Error(`${this.cli} returned no output (exit ${code})${tail ? `: ${tail}` : ''}`);
    }
    return text.slice(0, 32_000);
  }
}

export function createAdapter(family: CliFamily, opts: CliAdapterOptions = {}): ParticipantAdapter { return new CliAdapter(family, CLI_SPECS[family], opts); }

export async function detectAll(families: CliFamily[] = CLI_FAMILIES): Promise<Availability[]> {
  return Promise.all(families.map(f => new CliAdapter(f).availability()));
}

/** Scripted adapter for tests and the SDK smoke test — never touches a real CLI. */
export class FakeAdapter implements ParticipantAdapter {
  readonly cli: CliFamily;
  readonly calls: string[] = [];
  constructor(family: CliFamily, private script: (prompt: string, call: number) => string, private present = true) { this.cli = family; }
  async availability(): Promise<Availability> {
    return this.present ? { cli: this.cli, available: true, version: 'fake-1.0' } : { cli: this.cli, available: false, detail: 'UNAVAILABLE: fake absent' };
  }
  async speak(prompt: string): Promise<string> { this.calls.push(prompt); return this.script(prompt, this.calls.length); }
}
