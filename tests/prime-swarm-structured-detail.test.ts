import { afterEach, describe, expect, it, vi } from 'vitest';
import { SwarmClient, SwarmError } from '../src/prime/swarm.js';

// The global fetch is replaced. No real worker or model is called.
const RUN = 'a'.repeat(32);
const PLAIN = 'Swarm worker answered HTTP 422';
afterEach(() => { vi.restoreAllMocks(); });
const calls = [
  { name: 'run', call: (c: SwarmClient) => c.run({ objective: 'Go.' }) },
  { name: 'status', call: (c: SwarmClient) => c.status(RUN) },
];

describe.each(calls)('SwarmClient.$name when the worker refuses', ({ call }) => {
  async function refusal(body: unknown, status = 422): Promise<SwarmError> {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify(body), { status }));
    const error = await (call(new SwarmClient()) as Promise<unknown>).then(
      () => { throw new Error('the call was expected to reject'); },
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(SwarmError);
    return error as SwarmError;
  }
  it('shows every msg of a validation list and no other field', async () => {
    const { message } = await refusal({ detail: [
      { type: 'too_short', loc: ['body', 'objective'], msg: 'Too short', input: 'my words' },
      { type: 'too_big', loc: ['body', 'budget'], msg: 'Too expensive', input: 'my budget' },
    ] });
    expect(message).toBe(PLAIN + ': Too short; Too expensive');
  });
  it.each([
    [{ detail: { message: 'No seats left', input: 'my words' } }, 'No seats left'],
    [{ detail: { error: 'Queue is full', input: 'my words' } }, 'Queue is full'],
    [{ detail: { message: ' ', error: 'Queue is full' } }, 'Queue is full'],
    [{ error: { message: 'Not accepted', input: 'my words' } }, 'Not accepted'],
    [{ detail: [null, 'loose', { msg: 5 }, { msg: 'Usable' }] }, 'Usable'],
  ])('shows only the explanation of %j', async (body, text) => {
    expect((await refusal(body)).message).toBe(PLAIN + ': ' + text);
  });
  it.each([
    [{ detail: [] }], [{ detail: {} }], [{ detail: [{ input: 'my words' }] }],
    [{ detail: [{ msg: '' }, { msg: ' ' }] }], [{ detail: { message: 5, error: null } }],
    [{ error: { code: 'my words' } }], [{}],
  ])('gives no reason for %j', async body => {
    expect((await refusal(body)).message).toBe(PLAIN);
  });
  it('keeps the message for plain text', async () => {
    expect((await refusal({ detail: 'budget invalid' })).message).toBe(PLAIN + ': budget invalid');
    expect((await refusal({ error: 'not now' })).message).toBe(PLAIN + ': not now');
    expect((await refusal({ detail: 'x'.repeat(900) })).message)
      .toBe(PLAIN + ': ' + 'x'.repeat(200));
  });
  it('hides a credential that lies across the cut', async () => {
    const text = 'a'.repeat(190) + ' sk-' + 'x'.repeat(24);
    for (const detail of [[{ msg: text }], { message: text }, { error: text }]) {
      const { message } = await refusal({ detail });
      expect(message).toContain('[REDACT');
      expect(message).not.toContain('sk-');
    }
  });
  it('hides a credential after an entry with an open quote', async () => {
    const { message } = await refusal({ detail: [
      { msg: 'password: "cut' }, { msg: 'password: "two words"' },
    ] });
    expect(message).toContain('[REDACTED]');
    expect(message).not.toContain('words');
  });
  it('bounds the whole message', async () => {
    const many = Array.from({ length: 5000 }, () => ({ msg: 'Too short' }));
    for (const detail of [many, [{ msg: 'x'.repeat(5000) }], { message: 'x'.repeat(5000) }]) {
      const { message } = await refusal({ detail });
      expect(message.startsWith(PLAIN + ': ')).toBe(true);
      expect(message.length).toBeLessThanOrEqual(300);
    }
  });
  it.each([[404, 404], [422, 400], [500, 502], [503, 502]])(
    'maps HTTP %i to status %i', async (http, status) => {
      expect(await refusal({ detail: [{ msg: 'Refused' }] }, http)).toMatchObject({
        status, message: `Swarm worker answered HTTP ${http}: Refused`,
      });
    });
});
