import { describe, expect, it } from 'vitest';
import { PrimeHub, unwrap } from '../src/prime/hub.js';

const billing = 'HTTP 402 payment required';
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

type Fields = Record<string, unknown>;
const toolError = (fields: Fields) => ({
  isError: true, content: [{ type: 'text', text: JSON.stringify(fields) }],
});
/** Every way an answer that holds these fields is refused. */
const refusals: [string, (fields: Fields) => unknown][] = [
  ['the status error', fields => ({ status: 'error', ...fields })],
  ['the status failed', fields => ({ status: 'failed', ...fields })],
  ['ok false', fields => ({ ok: false, ...fields })],
  ['the verdict denied', fields => ({ verdict: 'denied', ...fields })],
  ['a failed body', fields => ({ status_code: 200, body: { status: 'failed', ...fields } })],
  ['status code 402', fields => ({ status_code: 402, body: fields })],
  ['status code 402 and JSON text', fields => ({
    status_code: 402, body: JSON.stringify(fields),
  })],
  ['an MCP tool error', toolError],
];

describe.each(refusals)('an error object in an answer with %s', (_name, refused) => {
  it('gives its message as the reason', () => {
    expect(thrown(refused({ error: { message: billing, code: 402 } }))).toBe(billing);
  });

  it('is redacted, bounded and shows no other field', () => {
    const name = ['api', 'key'].join('_');
    const message = `Refused because ${name}=placeholder is not accepted. ${'x'.repeat(900)}`;
    const text = thrown(refused({ error: { [name]: 'neighbour', message, code: 'E-17' } }));
    expect(text).toContain(`${name}=[REDACTED] is not accepted`);
    expect(text).not.toMatch(/placeholder|neighbour|E-17/);
    expect(text).toHaveLength(600);
    const short = thrown(refused({ error: { [name]: 'neighbour', message: billing } }));
    expect(short).toBe(billing);
  });

  it.each([{}, { message: '' }, { message: ' \n' }, { message: 7 }, { code: 402 }])(
    'gives no reason when it is %j', error => {
      expect(thrown(refused({ error }))).toBe(generic);
    });

  it('keeps the required scope', () => {
    const text = thrown(refused({ required: scope, error: { message: billing } }));
    expect(text).toBe(`Scope required: ${scope}; ${billing}`);
    expect(thrown(refused({ required: scope, error: {} }))).toBe(`Scope required: ${scope}`);
  });
});

describe('an error object next to other reasons', () => {
  it('leaves the outer text error when it gives none', () => {
    const answer = { status_code: 500, error: 'HTTP 500' };
    expect(thrown({ ...answer, body: { error: {} } })).toBe('HTTP 500');
    expect(thrown({ ...answer, body: { error: { message: ' ' } } })).toBe('HTTP 500');
  });

  it('is shown together with a text detail', () => {
    const body = { detail: 'Top up first', error: { message: billing } };
    expect(thrown({ status_code: 402, body })).toBe(`Top up first; ${billing}`);
  });

  it('is preferred when it is the own error of a tool error', () => {
    const answer = toolError({ note: 'other' });
    expect(thrown({ ...answer, error: { message: billing } })).toBe(billing);
    expect(thrown({ ...toolError({ error: billing }), error: {} })).toBe(billing);
  });

  it('does not refuse an answer without a failing status or flag', () => {
    const body = { error: { message: billing } };
    expect(unwrap({ status_code: 200, body })).toEqual(body);
  });
});

describe('a reviewed SDK request answered with an error object', () => {
  it('is blocked with the reason and recorded as a billing refusal', async () => {
    const id = 'echo.fixture.run';
    const body = { status: 'failed', error: { message: billing, code: 402 } };
    const hub = new PrimeHub({
      capabilities: [],
      sdk: {
        search: async () => [],
        read: async () => ({ registration_state: 'registered', capability: { id } }),
        invoke: async () => ({ status_code: 200, body }),
      },
    });
    const ticket = await hub.prepare({ target: 'sdk', name: id, arguments: {} });
    const result = await hub.execute(ticket.id, ticket.digest);
    expect(result.state).toBe('blocked');
    expect(result.detail).toContain(billing);
    expect(hub.outcomes().last(id)?.category).toBe('billing');
  });
});
