/**
 * Boardroom participant adapters — one per AI CLI family.
 * Each adapter detects availability (binary probe + --version) and invokes the
 * CLI in its documented non-interactive mode. Verified against --help on:
 *   muse   (QUENCH 2026-12-18): `muse exec [PROMPT]` headless
 *   claude (QUENCH 2026-12-18): `claude -p/--print` non-interactive
 *   codex  (this host 2026-12-18): `codex exec [PROMPT]`, --skip-git-repo-check, -s read-only
 * Documented but not locally verified (binary absent where probed; adapter
 * still probes at runtime and degrades to UNAVAILABLE):
 *   gemini: `gemini -p <prompt>` · grok: `grok -p <prompt>` · qwen: `qwen -p <prompt>`
 *   opencode (FORGE): `opencode run <prompt>` · copilot (FORGE): `copilot -p <prompt>`
 * Codex on QUENCH is not on PATH (its seat launches another way), so the codex
 * detector also checks npm global shim locations before declaring UNAVAILABLE.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Availability, CliFamily, ParticipantAdapter } from './types.js';
import { CLI_FAMILIES } from './types.js';

export interface CliSpec {
  family: CliFamily;
  /** Candidate binary names/paths, in probe order. */
  binaries: string[];
  versionArgs: string[];
  /** Build argv for one headless turn. */
  argv: (prompt: string) => string[];
  verified: string;
}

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

export const CLI_SPECS: Record<CliFamily, CliSpec> = {
  muse:     { family: 'muse',     binaries: npmShims('muse'),     versionArgs: ['--version'], argv: p => ['exec', p], verified: 'help-verified QUENCH 2026-12-18 (muse exec)' },
  claude:   { family: 'claude',   binaries: npmShims('claude'),   versionArgs: ['--version'], argv: p => ['-p', p], verified: 'help-verified QUENCH 2026-12-18 (claude --print)' },
  codex:    { family: 'codex',    binaries: npmShims('codex'),    versionArgs: ['--version'], argv: p => ['exec', '--skip-git-repo-check', '-s', 'read-only', p], verified: 'help-verified 2026-12-18 (codex exec); detector also checks npm global shims (QUENCH PATH gap)' },
  gemini:   { family: 'gemini',   binaries: npmShims('gemini'),   versionArgs: ['--version'], argv: p => ['-p', p], verified: 'documented -p mode; not installed on probed hosts' },
  grok:     { family: 'grok',     binaries: npmShims('grok'),     versionArgs: ['--version'], argv: p => ['-p', p], verified: 'documented -p mode; not installed on probed hosts' },
  qwen:     { family: 'qwen',     binaries: npmShims('qwen'),     versionArgs: ['--version'], argv: p => ['-p', p], verified: 'documented -p mode; not installed on probed hosts' },
  opencode: { family: 'opencode', binaries: npmShims('opencode'), versionArgs: ['--version'], argv: p => ['run', p], verified: 'present on FORGE (/usr/bin/opencode, probed 2026-12-18); run mode documented, not help-verified' },
  copilot:  { family: 'copilot',  binaries: npmShims('copilot'),  versionArgs: ['--version'], argv: p => ['-p', p], verified: 'present on FORGE (/usr/bin/copilot, probed 2026-12-18); -p mode documented, not help-verified' },
};

const MAX_OUTPUT = 256_000;

function runCapture(bin: string, args: string[], timeoutMs: number, signal?: AbortSignal): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(bin, args, { shell: process.platform === 'win32', signal, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = []; let size = 0;
    const errChunks: Buffer[] = []; let errSize = 0;
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (d: Buffer) => { size += d.length; if (size <= MAX_OUTPUT) chunks.push(d); });
    child.stderr.on('data', (d: Buffer) => { errSize += d.length; if (errSize <= 16_000) errChunks.push(d); });
    child.on('error', err => { clearTimeout(timer); rejectPromise(err); });
    child.on('close', code => { clearTimeout(timer); resolvePromise({ code, out: Buffer.concat(chunks).toString('utf8'), err: Buffer.concat(errChunks).toString('utf8') }); });
  });
}

export class CliAdapter implements ParticipantAdapter {
  readonly cli: CliFamily;
  private spec: CliSpec;
  private resolvedBin?: string;
  constructor(family: CliFamily, spec: CliSpec = CLI_SPECS[family]) { this.cli = family; this.spec = spec; }

  async availability(): Promise<Availability> {
    for (const bin of this.spec.binaries) {
      if (bin.includes('/') || bin.includes('\\')) { if (!existsSync(bin)) continue; }
      try {
        const { code, out } = await runCapture(bin, this.spec.versionArgs, 15_000);
        if (code === 0) { this.resolvedBin = bin; return { cli: this.cli, available: true, version: out.trim().split('\n')[0].slice(0, 120), detail: this.spec.verified }; }
      } catch { /* try next candidate */ }
    }
    return { cli: this.cli, available: false, detail: `UNAVAILABLE: no working binary among ${this.spec.binaries.join(', ')}` };
  }

  async speak(prompt: string, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<string> {
    const bin = this.resolvedBin || this.spec.binaries[0];
    const { code, out, err } = await runCapture(bin, this.spec.argv(prompt), opts.timeoutMs ?? 300_000, opts.signal);
    const text = out.trim();
    if (!text) {
      const tail = err.trim().split('\n').filter(Boolean).slice(-2).join(' ').replace(/(bearer|api[-_ ]?key|token)\s+\S+/gi, '$1 <redacted>').slice(0, 300);
      throw new Error(`${this.cli} returned no output (exit ${code})${tail ? `: ${tail}` : ''}`);
    }
    return text.slice(0, 32_000);
  }
}

export function createAdapter(family: CliFamily): ParticipantAdapter { return new CliAdapter(family); }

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
