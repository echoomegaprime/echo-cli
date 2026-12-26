import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SWARM, SwarmClient } from '../src/prime/swarm.js';
import { AdkClient, DEFAULT_ADK } from '../src/prime/agents.js';
import { BotsClient, DEFAULT_BOTS } from '../src/prime/bots.js';
import { DEFAULT_VOICE, VoiceClient } from '../src/prime/voice.js';
import { LocalModel } from '../src/code/model.js';
import { deadlineSignal } from '../src/deadline.js';

setFlagsFromString('--expose_gc');
const gc = runInNewContext('gc') as () => void;
let server: Server, url = '', churn: ReturnType<typeof setInterval>;
beforeAll(async () => {
  server = createServer(() => { /* accepts the request and never answers */ });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  churn = setInterval(() => gc(), 20);
});
afterAll(async () => { clearInterval(churn); server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); });
async function within<T>(work: Promise<T>): Promise<{ value?: T; error?: Error & { status?: number }; hung?: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ hung: boolean }>(r => { timer = setTimeout(() => r({ hung: true }), 3000); });
  try { return await Promise.race([work.then(value => ({ value }), error => ({ error })), late]); } finally { clearTimeout(timer); }
}
describe('a server that never answers', () => {
  it('ends every client at its time limit even when memory is collected meanwhile', async () => {
    const swarm = await within(new SwarmClient({ ...DEFAULT_SWARM, baseUrl: url }, { health: 300, run: 300, status: 300 }).health());
    expect(swarm.hung).toBeUndefined(); expect(swarm.error?.status).toBe(504);
    const adk = await within(new AdkClient({ ...DEFAULT_ADK, baseUrl: url }, { health: 300, mutate: 300, read: 300 }).health());
    expect(adk.hung).toBeUndefined(); expect(adk.error?.status).toBe(504);
    const bots = await within(new BotsClient({ ...DEFAULT_BOTS, baseUrl: url }, { health: 300, mutate: 300, poll: 300 }).health());
    expect(bots.hung).toBeUndefined(); expect(bots.error?.status).toBe(504);
    const voice = await within(new VoiceClient({ ...DEFAULT_VOICE, gatewayUrl: url }, { maxInFlight: 3, healthTtlMs: 1, healthTimeoutMs: 300 }).status());
    expect(voice.hung).toBeUndefined(); expect(voice.value).toMatchObject({ available: false, reason: 'Voice gateway health check timed out' });
    const model = await within(new LocalModel(url, 'test-model', 300).models());
    expect(model.hung).toBeUndefined(); expect(model.error).toBeInstanceOf(Error);
  }, 30000);
});
describe('deadlineSignal', () => {
  const ended = (s: AbortSignal) => within(new Promise<unknown>(r => s.addEventListener('abort', () => r(s.reason), { once: true })));
  it('ends with a TimeoutError at the limit, with and without a parent signal', async () => {
    expect((await ended(deadlineSignal(150))).value).toMatchObject({ name: 'TimeoutError' });
    expect((await ended(deadlineSignal(150, new AbortController().signal))).value).toMatchObject({ name: 'TimeoutError' });
  });
  it('ends at once with the parent reason', () => {
    const parent = new AbortController(), signal = deadlineSignal(60000, parent.signal), reason = new Error('stop');
    expect(signal.aborted).toBe(false); parent.abort(reason);
    expect(signal.aborted).toBe(true); expect(signal.reason).toBe(reason);
    expect(deadlineSignal(60000, AbortSignal.abort(reason)).reason).toBe(reason);
  });
});
describe('source rule', () => {
  it('never combines AbortSignal.timeout with AbortSignal.any outside deadline.ts', () => {
    const found = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts') && f !== 'deadline.ts')
      .filter(f => { const text = readFileSync(join('src', f), 'utf8'); return /AbortSignal\.any\(\[[^\n]*AbortSignal\.timeout/.test(text); });
    expect(found).toEqual([]);
  });
});
