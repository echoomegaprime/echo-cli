import { describe, expect, it } from 'vitest';
import { PrimeHub, unwrap } from '../src/prime/hub.js';

type Fields = Record<string, unknown>;
const mcp = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const http = (status_code: number, body: unknown) => ({ status_code, body });
const outer = 'outer refusal';
const scope = 'fixture.read';

function thrown(value: unknown): string {
  try {
    unwrap(value);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('unwrap returned a success');
}

const refusals: Fields[] = [
  { ok: false }, { success: false },
  { verdict: 'denied' }, { verdict: 'gated' }, { verdict: 'blocked' },
  { status: 'failed' }, { status: 'error' },
];
const unrefused: Fields[] = [
  {},
  { detail: 'inner detail' },
  { status: 'ok' },
  { status: 'ok', result: http(200, { value: 7 }) },
];

describe.each([
  ['plain answer', (value: unknown) => value],
  ['MCP text answer', mcp],
] as const)('a %s with an object sdk_result', (_name, wrap) => {
  describe.each(refusals)('refused by %j', refusal => {
    it.each(unrefused)('throws the outer reason around %j', sdk_result => {
      const answer = { ...refusal, sdk_result };
      expect(thrown(wrap({ ...answer, error: outer }))).toBe(outer);
      expect(thrown(wrap({ ...answer, error: { message: outer, code: 7 } }))).toBe(outer);
      expect(thrown(wrap({ ...answer, reason: outer }))).toBe(outer);
      expect(thrown(wrap(answer))).toBe('Owner refused the request');
    });

    it('keeps the scope a refused sdk_result requires', () => {
      const body = JSON.stringify({ detail: { error: 'scope denied', required: scope } });
      for (const fields of [{ required: scope }, { error: 'HTTP 403', body }]) {
        const answer = { ...refusal, sdk_result: { ok: false, ...fields } };
        expect(thrown(wrap(answer))).toContain(`Scope required: ${scope}`);
        const message = thrown(wrap({ ...answer, error: outer }));
        expect(message).toContain(`Scope required: ${scope}`);
        expect(message).toContain(outer);
      }
    });
  });

  it('shows the outer error next to an outer scope', () => {
    expect(thrown(wrap({ ok: false, required: scope, error: outer, sdk_result: {} })))
      .toBe(`Scope required: ${scope}; ${outer}`);
  });

  it('keeps both reasons within the bound', () => {
    const long = 'x'.repeat(900);
    const sdk_result = { ok: false, error: long };
    const message = thrown(wrap({ ok: false, error: outer, sdk_result }));
    expect(message).toContain(outer);
    expect(message).toHaveLength(600);
    const scoped = { ok: false, required: scope };
    expect(thrown(wrap({ ok: false, error: long, sdk_result: scoped }))).toContain(scope);
  });

  it('keeps every refusal of nested answers', () => {
    const sdk_result = { success: false, reason: 'middle reason', sdk_result: { status: 'ok' } };
    expect(thrown(wrap({ ok: false, error: outer, sdk_result })))
      .toBe(`middle reason; ${outer}`);
    expect(thrown(wrap({ ok: true, sdk_result }))).toBe('middle reason');
  });

  it('is decoded as before when the outer answer is not refused', () => {
    const sdk_result = { status: 'ok', result: http(200, { value: 7 }) };
    expect(unwrap(wrap({ ok: true, sdk_result }))).toEqual({ value: 7 });
    expect(unwrap(wrap({ sdk_result }))).toEqual({ value: 7 });
    expect(thrown(wrap({ ok: true, sdk_result: { ok: false, error: 'inner refusal' } })))
      .toBe('inner refusal');
    const text = { ok: true, sdk_result: 'owner returned text' };
    expect(unwrap(wrap(text))).toEqual(text);
  });
});

describe('a reviewed SDK request answered with an outer refusal', () => {
  async function execute(answer: unknown) {
    const id = 'echo.fixture.run';
    const hub = new PrimeHub({
      capabilities: [],
      sdk: {
        search: async () => [],
        read: async () => ({ registration_state: 'registered', capability: { id } }),
        invoke: async () => answer,
      },
    });
    const ticket = await hub.prepare({ target: 'sdk', name: id, arguments: {} });
    return hub.execute(ticket.id, ticket.digest);
  }

  it('is blocked with the outer reason', async () => {
    const result = await execute({ ok: false, error: outer, sdk_result: { status: 'ok' } });
    expect(result).toMatchObject({ state: 'blocked', detail: outer });
  });

  it('stays uncertain when the inner answer was oversized', async () => {
    const sdk_result = http(200, 'x'.repeat(1048577));
    const result = await execute({ ok: false, error: outer, sdk_result });
    expect(result.state).toBe('uncertain');
    expect(result.detail).toContain(outer);
  });
});
