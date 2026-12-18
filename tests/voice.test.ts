import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EchoGatewayTtsProvider, ElevenLabsTtsProvider, PiperTtsProvider, FakeTtsProvider, FakeSttProvider, CommandSttProvider, silentWav, type RunFn } from '../src/code/voice/providers.js';
import { assignVoices } from '../src/code/voice/voices.js';
import { matchWakePhrase, phoneticKey, similarity, DEFAULT_WAKE_THRESHOLD } from '../src/code/voice/wakeword.js';
import { VOICE_CAPABILITY, voiceSpeak, voiceWakeCheck, voiceSmoke } from '../src/code/voice/capability.js';
import type { SeatSpec } from '../src/code/boardroom/types.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'voice-')); });

const seats: SeatSpec[] = [
  { id: 'claude-1', cli: 'claude', role: 'proposer' },
  { id: 'codex-1', cli: 'codex', role: 'critic' },
];

describe('echo-gateway provider (sanctioned route, injected MCP transport)', () => {
  const callTool = async (name: string) => {
    if (name === 'echo_personality_gateway_health') return { status: 'degraded' };
    if (name === 'echo_personality_synthesize') return { audio: { ref: 'gateway://audio/abc' } };
    throw new Error(`unexpected tool ${name}`);
  };
  it('reports available when the gateway answers, with the identity caveat in detail', async () => {
    const p = new EchoGatewayTtsProvider({ callTool });
    const status = await p.availability();
    expect(status.available).toBe(true);
    expect(status.detail).toContain('degraded');
  });
  it('synthesizes via chatterbox with confirm LOCAL only', async () => {
    const seen: Record<string, unknown>[] = [];
    const spy = async (name: string, args: Record<string, unknown>) => { seen.push({ name, ...args }); return callTool(name); };
    const p = new EchoGatewayTtsProvider({ callTool: spy });
    const res = await p.speak({ text: 'Hello room.', voice: { id: 'chair', provider: 'echo-gateway', personaId: 'echo', label: 'Echo' } });
    expect(res.audioRef).toBe('gateway://audio/abc');
    expect(res.remote).toBe(true);
    expect(seen[0].provider).toBe('chatterbox');
    expect(seen[0].confirm).toBe('LOCAL');
  });
  it('is unavailable with an exact reason when no gateway command is configured', async () => {
    const p = new EchoGatewayTtsProvider({ env: {} });
    const status = await p.availability();
    expect(status.available).toBe(false);
    expect(status.detail).toContain('ECHO_VOICE_GATEWAY_MCP_CMD');
  });
});

describe('elevenlabs provider (configured adapter, fake fetch — no live calls)', () => {
  const fakeFetch = (subscription: object, voices: object) => async (url: string, init?: RequestInit) => {
    void init;
    if (url.includes('/user/subscription')) return { ok: true, status: 200, json: async () => subscription } as Response;
    if (url.includes('/voices')) return { ok: true, status: 200, json: async () => voices } as Response;
    if (url.includes('/text-to-speech/')) return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer } as unknown as Response;
    throw new Error(`unexpected url ${url}`);
  };
  it('zero credits => unavailable (the 2027-01-09 reset guard)', async () => {
    const p = new ElevenLabsTtsProvider({ apiKey: 'test-key', fetchImpl: fakeFetch({ character_count: 600_000, character_limit: 600_000 }, { voices: [] }) as typeof fetch });
    const status = await p.availability();
    expect(status.available).toBe(false);
    expect(status.detail).toContain('0 characters remaining');
  });
  it('no key => unavailable, key never required in code or output', async () => {
    const p = new ElevenLabsTtsProvider({ env: {} });
    expect((await p.availability()).available).toBe(false);
  });
  it('lists voices and writes synthesized audio to a file', async () => {
    const p = new ElevenLabsTtsProvider({ apiKey: 'test-key', fetchImpl: fakeFetch({ character_count: 10, character_limit: 1000 }, { voices: [{ voice_id: 'v1', name: 'Rachel' }, { voice_id: 'v2', name: 'Adam' }] }) as typeof fetch });
    const voices = await p.listVoices();
    expect(voices.map(v => v.providerVoiceId)).toEqual(['v1', 'v2']);
    const out = join(dir, 'el.wav');
    const res = await p.speak({ text: 'One short sentence.', voice: voices[0], outPath: out });
    expect(res.audioRef).toBe(out);
    expect(readFileSync(out).length).toBe(4);
  });
});

describe('piper provider (fake runner)', () => {
  it('speaks through the local binary contract', async () => {
    const run: RunFn = async (_bin, args) => {
      const outIdx = args.indexOf('--output_file');
      if (outIdx >= 0) writeFileSync(args[outIdx + 1], silentWav());
      return { code: 0, out: '', err: '' };
    };
    const p = new PiperTtsProvider({ model: '/models/en.wav', run });
    expect((await p.availability()).available).toBe(true);
    const out = join(dir, 'piper.wav');
    const res = await p.speak({ text: 'Local speech.', voice: { id: 'piper-default', provider: 'piper', label: 'Piper' }, outPath: out });
    expect(existsSync(res.audioRef)).toBe(true);
  });
});

describe('per-seat voice assignment', () => {
  it('chair voice is distinct from every seat voice (fake provider)', async () => {
    const a = await assignVoices(new FakeTtsProvider(), seats);
    expect(a.chair.id).toBe('chair');
    const labels = new Set([a.chair.label, ...[...a.bySeat.values()].map(v => v.label)]);
    expect(labels.size).toBe(3);
  });
  it('gateway assignment uses personas, chair is the echo persona', async () => {
    const gw = new EchoGatewayTtsProvider({ callTool: async () => ({}) });
    const a = await assignVoices(gw, seats);
    expect(a.chair.personaId).toBe('echo');
    expect(a.bySeat.get('claude-1')?.personaId).toBe('echo-claude');
    expect(a.bySeat.get('codex-1')?.personaId).toBe('echo-codex');
  });
  it('honors explicit overrides', async () => {
    const a = await assignVoices(new FakeTtsProvider(), seats, { 'claude-1': 'custom-voice' });
    expect(a.bySeat.get('claude-1')?.providerVoiceId).toBe('custom-voice');
  });
});

describe('fuzzy wake word', () => {
  it('exact and clean matches accept', () => {
    expect(matchWakePhrase('Lyra').action).toBe('accept');
    expect(matchWakePhrase('hey lyra, what time is it').action).toBe('accept');
    expect(matchWakePhrase('echo speak').action).toBe('accept');
    expect(matchWakePhrase('echo talk to me about the plan').matched).toBe(true);
  });
  it('near-miss variants match but require confirmation (false-accept guard)', () => {
    for (const variant of ['Lira', 'Lyrah', 'lira are you there']) {
      const m = matchWakePhrase(variant);
      expect(m.matched, variant).toBe(true);
      expect(m.action, variant).toBe('confirm');
    }
  });
  it('background speech without a wake token rejects', () => {
    for (const bg of ['turn the volume up please', 'the meeting starts at noon tomorrow', 'clear out the garage and lock up', 'she sells seashells by the seashore']) {
      const m = matchWakePhrase(bg);
      expect(m.matched, bg).toBe(false);
      expect(m.action, bg).toBe('reject');
    }
  });
  it('a wake word buried deep in a sentence is not obeyed', () => {
    const m = matchWakePhrase('one two three four five six seven lyra');
    expect(m.matched).toBe(false);
  });
  it('best hypothesis wins from an n-best list', () => {
    const m = matchWakePhrase(['garbage words here', 'hey lyra']);
    expect(m.action).toBe('accept');
    expect(m.hypothesis).toBe('hey lyra');
  });
  it('threshold is configurable and defaults to the Forge 0.78', () => {
    expect(DEFAULT_WAKE_THRESHOLD).toBe(0.78);
    expect(matchWakePhrase('Lira', { threshold: 0.95 }).matched).toBe(false);
    expect(similarity('lyra', 'lyra')).toBe(1);
    expect(phoneticKey('lira')).toBe(phoneticKey('lyra'));
  });
});

describe('stt providers', () => {
  it('fake STT transcribes scripted text', async () => {
    const stt = new FakeSttProvider(() => 'hey lyra, ship it');
    const res = await stt.transcribeFile('/any.wav');
    expect(res.text).toContain('ship it');
  });
  it('command STT runs the configured command with the file as last arg', async () => {
    const audio = join(dir, 'a.wav'); writeFileSync(audio, silentWav());
    const run: RunFn = async (_bin, args) => ({ code: 0, out: `transcribed:${args[args.length - 1]}`, err: '' });
    const stt = new CommandSttProvider(['whisper', '--model', 'tiny'], { run });
    const res = await stt.transcribeFile(audio);
    expect(res.text).toBe(`transcribed:${audio}`);
  });
});

describe('echo.voice capability', () => {
  it('exposes the four echo.voice methods', () => {
    expect(Object.keys(VOICE_CAPABILITY.methods)).toEqual(['echo.voice.providers', 'echo.voice.speak', 'echo.voice.assign_voices', 'echo.voice.wake_check']);
    expect(VOICE_CAPABILITY.name).toBe('echo.voice');
  });
  it('speak + wake_check work through the handlers on fakes', async () => {
    const res = await voiceSpeak({ text: 'cap test', provider: 'fake' }, { provider: new FakeTtsProvider() });
    expect(res.provider).toBe('fake');
    expect(voiceWakeCheck({ text: 'hey lyra' }).action).toBe('accept');
  });
  it('smoke passes', async () => {
    const smoke = await voiceSmoke();
    expect(smoke.wake.matched).toBe(true);
    expect(smoke.seats).toBe(2);
  });
});
