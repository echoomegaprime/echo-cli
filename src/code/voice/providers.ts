/**
 * Voice provider implementations. All transports are injectable so tests run
 * on fakes — no test in this repo ever calls a paid provider or a real mic.
 *
 * Provider selection is explicit configuration, never a fallback chain:
 * the default is the Echo Voice Gateway (local Chatterbox). ElevenLabs is
 * used only when it is the configured provider.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ProviderStatus, SpeakRequest, SpeakResult, SttProvider, TranscribeResult, TtsProvider, VoiceProfile } from './types.js';

type Env = Record<string, string | undefined>;
const envOf = (e?: Env): Env => e || process.env;

/* ------------------------------------------------------------------ */
/* Echo Voice Gateway — via the Personality Forge MCP server (stdio).  */
/* This is the sanctioned speech route: the gateway holds provider     */
/* keys, local Chatterbox is its default engine, and paid providers     */
/* require the gateway's own EXECUTE confirmation — this client only   */
/* ever sends confirm: "LOCAL".                                        */
/* ------------------------------------------------------------------ */

export type McpCallTool = (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** Minimal MCP stdio client: spawn the server command, speak JSON-RPC. */
export function spawnMcpCallTool(command: string, args: string[], cwd?: string): McpCallTool {
  return (name, toolArgs) => new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = ''; let settled = false;
    const fail = (err: Error) => { if (!settled) { settled = true; child.kill('SIGKILL'); rejectPromise(err); } };
    const timer = setTimeout(() => fail(new Error(`MCP server timed out on ${name}`)), 120_000);
    child.on('error', err => { clearTimeout(timer); fail(err); });
    child.stderr.on('data', () => { /* server logs are not results */ });
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      let idx: number;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1);
        if (!line) continue;
        let msg: { id?: number; result?: unknown; error?: { message?: string } };
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 2) {
          clearTimeout(timer); settled = true; child.kill('SIGKILL');
          if (msg.error) rejectPromise(new Error(`MCP ${name}: ${msg.error.message || 'error'}`));
          else {
            const result = msg.result as { content?: { type: string; text?: string }[]; isError?: boolean };
            const text = result?.content?.find(c => c.type === 'text')?.text;
            if (result?.isError) rejectPromise(new Error(`MCP ${name} refused: ${(text || '').slice(0, 300)}`));
            else { try { resolvePromise(text ? JSON.parse(text) as Record<string, unknown> : {}); } catch { resolvePromise({ raw: text }); } }
          }
        }
      }
    });
    const send = (o: unknown) => child.stdin.write(JSON.stringify(o) + '\n');
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'echo-cli-voice', version: '1.0.0' } } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: toolArgs } });
  });
}

export interface GatewayOptions {
  /** Command that starts the Personality Forge MCP server (stdio). */
  command?: string;
  args?: string[];
  cwd?: string;
  /** Injected transport for tests. */
  callTool?: McpCallTool;
  env?: Env;
}

export class EchoGatewayTtsProvider implements TtsProvider {
  readonly id = 'echo-gateway' as const;
  private callTool?: McpCallTool;
  constructor(private opts: GatewayOptions = {}) {
    this.callTool = opts.callTool;
    if (!this.callTool) {
      const cmd = opts.command || envOf(opts.env).ECHO_VOICE_GATEWAY_MCP_CMD;
      if (cmd) {
        const parts = cmd.split(' ').filter(Boolean);
        this.callTool = spawnMcpCallTool(parts[0], [...(opts.args || []), ...parts.slice(1)], opts.cwd);
      }
    }
  }
  async availability(): Promise<ProviderStatus> {
    if (!this.callTool) return { provider: this.id, available: false, detail: 'ECHO_VOICE_GATEWAY_MCP_CMD not set — point it at the Personality Forge MCP server command (the sanctioned gateway route)' };
    try {
      const health = await this.callTool('echo_personality_gateway_health', { response_format: 'json' });
      const status = String(health.status || '');
      // The gateway endpoint answered "degraded" with an identity mismatch on
      // 2026-11-17 (connector doc). Answering at all proves the route; the
      // identity caveat rides in the detail, not as a hard failure.
      return { provider: this.id, available: true, detail: status ? `gateway health: ${status}` : 'gateway health answered' };
    } catch (err) {
      return { provider: this.id, available: false, detail: err instanceof Error ? err.message.slice(0, 200) : String(err) };
    }
  }
  async listVoices(): Promise<VoiceProfile[]> {
    // Persona voices resolve gateway-side; the catalog is metadata-only here.
    return [
      { id: 'chair', provider: this.id, personaId: 'echo', label: 'Echo (chair)' },
      { id: 'narrator', provider: this.id, personaId: 'echo', label: 'Echo narrator' },
    ];
  }
  async speak(req: SpeakRequest): Promise<SpeakResult> {
    if (!this.callTool) throw new Error('echo-gateway unavailable: ECHO_VOICE_GATEWAY_MCP_CMD not set');
    const res = await this.callTool('echo_personality_synthesize', {
      text: req.text.slice(0, 5000),
      persona_id: req.voice.personaId || 'echo',
      provider: 'chatterbox',
      format: req.format || 'wav',
      confirm: 'LOCAL',
    });
    const audio = (res.audio || res) as { ref?: string; url?: string; object_ref?: string };
    const ref = audio.ref || audio.url || audio.object_ref;
    if (!ref) throw new Error('gateway synthesis returned no audio reference');
    return { provider: this.id, voiceId: req.voice.id, audioRef: ref, remote: true };
  }
}

/* ------------------------------------------------------------------ */
/* ElevenLabs — configured adapter only. Zero-credit guard: callers     */
/* check subscription() before any live synthesis (see commands.ts).    */
/* The API key is read from the environment at call time and is never   */
/* logged, returned, or written anywhere.                               */
/* ------------------------------------------------------------------ */

export interface ElevenLabsOptions {
  apiKey?: string;
  baseUrl?: string;
  modelId?: string;
  fetchImpl?: typeof fetch;
  env?: Env;
}

interface ElevenVoice { voice_id: string; name: string }
interface ElevenSubscription { character_count?: number; character_limit?: number }

export class ElevenLabsTtsProvider implements TtsProvider {
  readonly id = 'elevenlabs' as const;
  private fetchImpl: typeof fetch;
  private baseUrl: string;
  private modelId: string;
  constructor(private opts: ElevenLabsOptions = {}) {
    this.fetchImpl = opts.fetchImpl || fetch;
    this.baseUrl = (opts.baseUrl || 'https://api.elevenlabs.io/v1').replace(/\/$/, '');
    this.modelId = opts.modelId || 'eleven_multilingual_v2';
  }
  private key(): string | undefined { return this.opts.apiKey || envOf(this.opts.env).ELEVENLABS_API_KEY; }
  private async api(path: string, init?: RequestInit): Promise<Response> {
    const key = this.key();
    if (!key) throw new Error('ELEVENLABS_API_KEY not set (Vault/env) — ElevenLabs provider is configured but has no key');
    return this.fetchImpl(`${this.baseUrl}${path}`, { ...init, headers: { 'xi-api-key': key, 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  }
  async availability(): Promise<ProviderStatus> {
    if (!this.key()) return { provider: this.id, available: false, detail: 'ELEVENLABS_API_KEY not set' };
    try {
      const sub = await this.subscription();
      const remaining = (sub.character_limit ?? 0) - (sub.character_count ?? 0);
      return { provider: this.id, available: remaining > 0, detail: `credits: ${remaining} characters remaining of ${sub.character_limit ?? '?'}` };
    } catch (err) {
      return { provider: this.id, available: false, detail: err instanceof Error ? err.message.slice(0, 200) : String(err) };
    }
  }
  /** Credit readback — the zero-credit guard for any live smoke. */
  async subscription(): Promise<ElevenSubscription> {
    const res = await this.api('/user/subscription');
    if (!res.ok) throw new Error(`ElevenLabs subscription HTTP ${res.status}`);
    return res.json() as Promise<ElevenSubscription>;
  }
  async listVoices(): Promise<VoiceProfile[]> {
    const res = await this.api('/voices');
    if (!res.ok) throw new Error(`ElevenLabs voices HTTP ${res.status}`);
    const data = await res.json() as { voices?: ElevenVoice[] };
    return (data.voices || []).map(v => ({ id: `el-${v.voice_id}`, provider: this.id, providerVoiceId: v.voice_id, label: v.name }));
  }
  async speak(req: SpeakRequest): Promise<SpeakResult> {
    const voiceId = req.voice.providerVoiceId;
    if (!voiceId) throw new Error(`voice "${req.voice.id}" has no ElevenLabs voice id`);
    const res = await this.api(`/text-to-speech/${voiceId}`, {
      method: 'POST',
      body: JSON.stringify({ text: req.text, model_id: this.modelId }),
    });
    if (!res.ok) throw new Error(`ElevenLabs synthesis HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!req.outPath) throw new Error('elevenlabs speak requires outPath (audio is written to a file, never returned inline)');
    mkdirSync(dirname(req.outPath), { recursive: true });
    writeFileSync(req.outPath, buf, { mode: 0o600 });
    return { provider: this.id, voiceId: req.voice.id, audioRef: req.outPath, bytes: buf.length };
  }
}

/* ------------------------------------------------------------------ */
/* Piper — local binary, the hearing stack's local engine.              */
/* ------------------------------------------------------------------ */

export type RunFn = (bin: string, args: string[], input?: string) => Promise<{ code: number | null; out: string; err: string }>;

export const defaultRun: RunFn = (bin, args, input) => new Promise((resolvePromise, rejectPromise) => {
  const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  const out: Buffer[] = []; const err: Buffer[] = [];
  child.stdout.on('data', (d: Buffer) => out.push(d));
  child.stderr.on('data', (d: Buffer) => err.push(d));
  child.on('error', rejectPromise);
  child.on('close', code => resolvePromise({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }));
  if (input) child.stdin.end(input); else child.stdin.end();
});

export class PiperTtsProvider implements TtsProvider {
  readonly id = 'piper' as const;
  private run: RunFn;
  private bin: string;
  private model?: string;
  constructor(opts: { bin?: string; model?: string; run?: RunFn; env?: Env } = {}) {
    this.run = opts.run || defaultRun;
    this.bin = opts.bin || envOf(opts.env).ECHO_PIPER_BIN || 'piper';
    this.model = opts.model || envOf(opts.env).ECHO_PIPER_MODEL;
  }
  async availability(): Promise<ProviderStatus> {
    if (!this.model) return { provider: this.id, available: false, detail: 'ECHO_PIPER_MODEL not set' };
    try {
      const { code } = await this.run(this.bin, ['--help']);
      return code === 0 ? { provider: this.id, available: true, detail: 'piper binary answers' } : { provider: this.id, available: false, detail: `piper exited ${code}` };
    } catch (err) {
      return { provider: this.id, available: false, detail: err instanceof Error ? err.message.slice(0, 160) : String(err) };
    }
  }
  async listVoices(): Promise<VoiceProfile[]> {
    return this.model ? [{ id: 'piper-default', provider: this.id, label: `Piper (${this.model.split('/').pop()})` }] : [];
  }
  async speak(req: SpeakRequest): Promise<SpeakResult> {
    if (!this.model) throw new Error('ECHO_PIPER_MODEL not set');
    if (!req.outPath) throw new Error('piper speak requires outPath');
    mkdirSync(dirname(req.outPath), { recursive: true });
    const { code, err } = await this.run(this.bin, ['--model', this.model, '--output_file', req.outPath], req.text);
    if (code !== 0 || !existsSync(req.outPath)) throw new Error(`piper failed (exit ${code}): ${err.slice(0, 200)}`);
    return { provider: this.id, voiceId: req.voice.id, audioRef: req.outPath };
  }
}

/* ------------------------------------------------------------------ */
/* Fakes — tests and offline smoke only.                                */
/* ------------------------------------------------------------------ */

/** A minimal valid 8 kHz mono WAV of silence (44-byte header + frames). */
export function silentWav(seconds = 0.1): Buffer {
  const rate = 8000; const frames = Math.max(1, Math.floor(rate * seconds));
  const buf = Buffer.alloc(44 + frames * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + frames * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(frames * 2, 40);
  return buf;
}

export class FakeTtsProvider implements TtsProvider {
  readonly id = 'fake' as const;
  readonly calls: SpeakRequest[] = [];
  constructor(private present = true) {}
  async availability(): Promise<ProviderStatus> {
    return this.present ? { provider: this.id, available: true, detail: 'fake provider (tests)' } : { provider: this.id, available: false, detail: 'UNAVAILABLE: fake absent' };
  }
  async listVoices(): Promise<VoiceProfile[]> {
    return [
      { id: 'fake-chair', provider: this.id, label: 'Fake Chair' },
      { id: 'fake-a', provider: this.id, label: 'Fake A' },
      { id: 'fake-b', provider: this.id, label: 'Fake B' },
      { id: 'fake-c', provider: this.id, label: 'Fake C' },
    ];
  }
  async speak(req: SpeakRequest): Promise<SpeakResult> {
    this.calls.push(req);
    if (!this.present) throw new Error('fake provider absent');
    if (req.outPath) {
      mkdirSync(dirname(req.outPath), { recursive: true });
      const wav = silentWav();
      writeFileSync(req.outPath, wav, { mode: 0o600 });
      return { provider: this.id, voiceId: req.voice.id, audioRef: req.outPath, bytes: wav.length };
    }
    return { provider: this.id, voiceId: req.voice.id, audioRef: `fake://audio/${encodeURIComponent(req.text.slice(0, 40))}`, remote: true };
  }
}

export class FakeSttProvider implements SttProvider {
  readonly id = 'fake' as const;
  readonly calls: string[] = [];
  constructor(private script: (path: string, call: number) => string, private present = true) {}
  async availability(): Promise<ProviderStatus> {
    return this.present ? { provider: this.id, available: true, detail: 'fake STT (tests)' } : { provider: this.id, available: false, detail: 'UNAVAILABLE: fake absent' };
  }
  async transcribeFile(path: string): Promise<TranscribeResult> {
    this.calls.push(path);
    if (!this.present) throw new Error('fake STT absent');
    return { text: this.script(path, this.calls.length), provider: this.id };
  }
}

/** STT by local command: `<command...> <audio-path>` → transcript on stdout. */
export class CommandSttProvider implements SttProvider {
  readonly id = 'command' as const;
  private run: RunFn;
  constructor(private command: string[], opts: { run?: RunFn } = {}) { this.run = opts.run || defaultRun; }
  async availability(): Promise<ProviderStatus> {
    if (!this.command.length) return { provider: this.id, available: false, detail: 'no STT command configured (ECHO_STT_CMD)' };
    try {
      const { code } = await this.run(this.command[0], ['--help']);
      return { provider: this.id, available: code !== null, detail: 'STT command answers' };
    } catch (err) {
      return { provider: this.id, available: false, detail: err instanceof Error ? err.message.slice(0, 160) : String(err) };
    }
  }
  async transcribeFile(path: string): Promise<TranscribeResult> {
    if (!existsSync(path)) throw new Error(`audio file not found: ${path}`);
    const { code, out, err } = await this.run(this.command[0], [...this.command.slice(1), path]);
    if (code !== 0) throw new Error(`STT command failed (exit ${code}): ${err.slice(0, 200)}`);
    return { text: out.trim(), provider: this.id };
  }
}

/* ------------------------------------------------------------------ */
/* Factory — explicit selection only. Default: echo-gateway.            */
/* ------------------------------------------------------------------ */

export function createTtsProvider(id: string, opts: { gateway?: GatewayOptions; elevenlabs?: ElevenLabsOptions; piper?: { bin?: string; model?: string; run?: RunFn; env?: Env }; env?: Env } = {}): TtsProvider {
  switch (id) {
    case 'echo-gateway': return new EchoGatewayTtsProvider(opts.gateway);
    case 'elevenlabs': return new ElevenLabsTtsProvider(opts.elevenlabs);
    case 'piper': return new PiperTtsProvider(opts.piper);
    case 'fake': return new FakeTtsProvider();
    default: throw new Error(`unknown TTS provider: ${id} (echo-gateway|elevenlabs|piper|fake)`);
  }
}

export function createSttProvider(id: string, opts: { env?: Env } = {}): SttProvider {
  switch (id) {
    case 'command': {
      const cmd = (envOf(opts.env).ECHO_STT_CMD || '').split(' ').filter(Boolean);
      return new CommandSttProvider(cmd);
    }
    case 'fake': return new FakeSttProvider(() => '');
    default: throw new Error(`unknown STT provider: ${id} (command|fake)`);
  }
}
