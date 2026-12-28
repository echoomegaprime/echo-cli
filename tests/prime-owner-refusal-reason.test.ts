import { describe, expect, it } from 'vitest';
import { unwrap } from '../src/prime/hub.js';
import { classifyOutcome } from '../src/prime/media-outcomes.js';

const credits = 'Insufficient credits';
const generic = 'Owner refused the request';
const scope = 'continuity.write';

function thrown(value: unknown): string {
  try {
    unwrap(value);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('unwrap returned a success');
}

describe('the reason of an answer with ok false', () => {
  const body = JSON.stringify({ detail: credits });

  it('is the text detail of its JSON body', () => {
    expect(thrown({ ok: false, body })).toBe(credits);
    expect(classifyOutcome('blocked', thrown({ ok: false, body })).category).toBe('billing');
  });

  it('keeps the outer error text next to it', () => {
    const message = thrown({ ok: false, error: 'HTTP 402', body });
    expect(message).toContain(credits);
    expect(message).toContain('HTTP 402');
  });

  it('keeps the text detail next to another field of the body', () => {
    const both = JSON.stringify({ error: 'payment_failed', required: scope, detail: credits });
    expect(thrown({ ok: false, body: both })).toContain(credits);
    expect(thrown({ ok: false, body: both })).toContain(scope);
    expect(thrown({ ok: false, required: scope, body })).toContain(credits);
  });

  it('is the outer error when the body holds no reason', () => {
    expect(thrown({ ok: false, error: 'HTTP 402', body: '{"detail":" "}' })).toBe('HTTP 402');
    expect(thrown({ ok: false, required: scope, error: 'HTTP 403' }))
      .toBe(`Scope required: ${scope}`);
  });
});

describe('the reason of an answer with a status code outside 200 to 299', () => {
  const bodies: [string, object, string][] = [
    ['error', { error: credits }, credits],
    ['reason', { reason: credits }, credits],
    ['text detail', { detail: credits }, credits],
    ['detail.error', { detail: { error: credits } }, credits],
    ['error next to an object detail', { error: credits, detail: { line: 1 } }, credits],
    ['required', { required: scope }, `Scope required: ${scope}`],
    ['detail.required', { detail: { required: scope } }, `Scope required: ${scope}`],
  ];

  it.each(bodies)('is found in %s', (_name, body, reason) => {
    for (const sent of [body, JSON.stringify(body)]) {
      const answer = { status_code: 402, body: sent };
      expect(thrown(answer)).toBe(reason);
      expect(thrown({ status: 'ok', result: answer })).toBe(reason);
      expect(thrown({ status: 'error', ...answer })).toBe(reason);
    }
  });

  it('never holds a body that is not JSON', () => {
    const answer = { status_code: 500, body: 'owner-response-private-fixture' };
    expect(thrown(answer)).toBe(generic);
    expect(thrown({ ...answer, ok: false, error: 'HTTP 500' })).toBe('HTTP 500');
  });

  it.each([undefined, null, '', '[]', '"quoted"', '{}', {}, { error: '' }, { detail: [] }])(
    'is the general sentence for the body %j', body => {
      expect(thrown({ status_code: 500, body })).toBe(generic);
      expect(thrown({ status_code: 500, error: 'HTTP 500', body })).toBe('HTTP 500');
    });

  it('is redacted and bounded', () => {
    const name = ['api', 'key'].join('_');
    const reason = `Refused because ${name}=placeholder is not accepted. ${'x'.repeat(900)}`;
    for (const body of [{ error: reason }, JSON.stringify({ detail: reason })]) {
      const message = thrown({ status_code: 400, body });
      expect(message).toContain(`${name}=[REDACTED] is not accepted`);
      expect(message).not.toContain('placeholder');
      expect(message).toHaveLength(600);
    }
  });

  it('does not apply to an answer with status code 200', () => {
    const body = { detail: credits };
    expect(unwrap({ status_code: 200, body })).toEqual(body);
  });
});
