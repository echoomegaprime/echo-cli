import { describe, expect, it } from 'vitest';
import { unwrap } from '../src/prime/hub.js';

const mcp = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const http = (status_code: number, body: unknown) => ({ status_code, body });

describe('sdk_result envelopes', () => {
  const answers = [
    ['plain answer', (value: unknown) => value],
    ['MCP text answer', mcp],
  ] as const;

  it.each(answers)('keeps a text or list sdk_result on a successful %s', (_name, wrap) => {
    for (const sdk_result of ['owner returned text', ['first item', 'second item']]) {
      const answer = { ok: true, sdk_result };
      expect(unwrap(wrap(answer))).toEqual(answer);
    }
  });

  it.each(answers)('throws the outer error of a refused %s', (_name, wrap) => {
    for (const sdk_result of ['owner failed here', ['partial result']]) {
      expect(() => unwrap(wrap({ ok: false, error: 'outer refusal', sdk_result })))
        .toThrow('outer refusal');
      expect(() => unwrap(wrap({ success: false, reason: 'outer reason', sdk_result })))
        .toThrow('outer reason');
      expect(() => unwrap(wrap({ verdict: 'denied', reason: 'denied here', sdk_result })))
        .toThrow('denied here');
      expect(() => unwrap(wrap({ status: 'failed', error: 'outer failure', sdk_result })))
        .toThrow('outer failure');
    }
  });

  it('still decodes an object sdk_result as a further envelope', () => {
    const answer = { ok: true, sdk_result: { status: 'ok', result: http(200, { value: 7 }) } };
    expect(unwrap(answer)).toEqual({ value: 7 });
  });

  it('still reports a required scope from a refused object sdk_result', () => {
    expect(() => unwrap({ ok: false, error: 'outer refusal', sdk_result: {
      ok: false,
      error: 'nested refusal',
      body: JSON.stringify({ detail: { error: 'scope denied', required: 'fixture.read' } }),
    } })).toThrow('fixture.read');
  });

  it('still throws for a 503 inside an object sdk_result', () => {
    expect(() => unwrap({ ok: true, sdk_result: {
      status: 'ok', result: http(503, { error: 'service unavailable' }),
    } })).toThrow('service unavailable');
  });
});
