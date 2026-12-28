import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE, VoiceClient, VoiceError } from '../src/prime/voice.js';

// Stand-in for the voice gateway. No real gateway or provider is called.
const ID = 'a'.repeat(32) + '.mp3';
const SPEAK = '/speak';
const AUDIO = `/public/audio/${ID}`;
const REPLY = JSON.stringify({ local_artifact_id: ID, format: 'mp3', provider: 'elevenlabs' });
const HALVES = [REPLY.slice(0, 30), REPLY.slice(30)];
const INTERRUPTED = { status: 499, message: 'Interrupted' };
const TIMED_OUT = {
  status: 504, message: expect.stringMatching(/timed out.*outcome unknown/),
};
type Body = { parts: string[]; stop?: () => void };

let limits: AbortController[] = [];
beforeEach(() => {
  limits = [];
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const limit = new AbortController();
    limits.push(limit);
    return limit.signal;
  });
});
afterEach(() => { vi.restoreAllMocks(); });

/** Ends the time limit of the request that is running now. */
const passLimit = () => {
  limits.at(-1)!.abort(new DOMException('The operation timed out', 'TimeoutError'));
};
/** Sends the parts, then calls `stop` and ends normally, without a read error. */
function stream({ parts, stop }: Body) {
  const left = parts.map(part => new TextEncoder().encode(part));
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = left.shift();
      if (next) { controller.enqueue(next); return; }
      stop?.();
      controller.close();
    },
  });
}
/** Answers each path with its body and returns the paths that were requested. */
function gateway(bodies: Record<string, Body>) {
  const seen: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    seen.push(path);
    return new Response(stream(bodies[path]), { status: 200 });
  });
  return seen;
}
const speak = (signal?: AbortSignal) => new VoiceClient(DEFAULT_VOICE).speak({ text: 'Hi' }, signal);
const failure = (work: Promise<unknown>) => work.then(
  () => { throw new Error('the call was expected to reject'); },
  (error: unknown) => error,
);

const places = [
  {
    name: 'a cut-off speak reply', requested: [SPEAK],
    bodies: (stop: () => void) => ({
      [SPEAK]: { parts: [HALVES[0]], stop }, [AUDIO]: { parts: ['ID3echo'] },
    }),
  },
  {
    name: 'a speak reply whose text is whole', requested: [SPEAK],
    bodies: (stop: () => void) => ({
      [SPEAK]: { parts: HALVES, stop }, [AUDIO]: { parts: ['ID3echo'] },
    }),
  },
  {
    name: 'cut-off audio', requested: [SPEAK, AUDIO],
    bodies: (stop: () => void) => ({
      [SPEAK]: { parts: HALVES }, [AUDIO]: { parts: ['ID3e'], stop },
    }),
  },
];

describe.each(places)('VoiceClient.speak with $name', ({ bodies, requested }) => {
  it('reports a caller abort that ends the body without a read error as Interrupted', async () => {
    const caller = new AbortController();
    const seen = gateway(bodies(() => caller.abort()));
    const error = await failure(speak(caller.signal));
    expect(error).toBeInstanceOf(VoiceError);
    expect(error).toMatchObject(INTERRUPTED);
    expect(seen).toEqual(requested);
  });
  it.each([false, true])('reports the time limit that ends the body (signal: %s)', async given => {
    const seen = gateway(bodies(passLimit));
    const error = await failure(speak(given ? new AbortController().signal : undefined));
    expect(error).toBeInstanceOf(VoiceError);
    expect(error).toMatchObject(TIMED_OUT);
    expect(seen).toEqual(requested);
  });
});

describe('VoiceClient without an interruption', () => {
  it.each([false, true])('returns all audio that arrives in parts (signal: %s)', async given => {
    const seen = gateway({ [SPEAK]: { parts: HALVES }, [AUDIO]: { parts: ['ID3', 'ec', 'ho'] } });
    const spoken = await speak(given ? new AbortController().signal : undefined);
    expect(spoken.audio).toEqual(Buffer.from('ID3echo'));
    expect(spoken.bytes).toBe(7);
    expect(seen).toEqual([SPEAK, AUDIO]);
  });
  it('still refuses a malformed speak reply', async () => {
    const seen = gateway({ [SPEAK]: { parts: [HALVES[0]] } });
    const error = await failure(speak(new AbortController().signal));
    expect(error).toBeInstanceOf(VoiceError);
    expect(error).toMatchObject({
      status: 502, message: expect.stringContaining('unrecognized'),
    });
    expect(seen).toEqual([SPEAK]);
  });
  it('still refuses audio that is not a valid mp3', async () => {
    gateway({ [SPEAK]: { parts: HALVES }, [AUDIO]: { parts: ['nope'] } });
    const error = await failure(speak(new AbortController().signal));
    expect(error).toBeInstanceOf(VoiceError);
    expect(error).toMatchObject({
      status: 502, message: expect.stringContaining('not valid mp3'),
    });
  });
});

describe('VoiceClient.status', () => {
  it('does not cache a health check whose body ended because the caller left', async () => {
    const caller = new AbortController();
    const client = new VoiceClient(DEFAULT_VOICE);
    const bodies: Record<string, Body> = {
      '/health': { parts: ['{"providers":'], stop: () => caller.abort() },
    };
    const seen = gateway(bodies);
    expect(await client.status(caller.signal)).toMatchObject({ available: false });
    bodies['/health'] = { parts: ['{"providers":{"elevenlabs":{"up":true}}}'] };
    expect(await client.status()).toMatchObject({ available: true });
    expect(seen).toEqual(['/health', '/health']);
  });
});
