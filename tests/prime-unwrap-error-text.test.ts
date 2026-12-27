import { describe, expect, it, vi } from 'vitest';
import { PrimeHub, unwrap, type McpConnection } from '../src/prime/hub.js';
import { connectionGateway } from '../src/prime/tools-bridge.js';

const sentence = 'Path is outside the allowed folders: /srv/private';
const generic = 'Owner refused the request';
const capability = { id: 'echo.fixture.run' };
const record = { capability, registration_state: 'registered', health_status: 'green' };
const content = (text: string) => [{ type: 'text', text }];
const refusal = (text: string) => ({ isError: true, content: content(text) });

function thrown(value: unknown): string {
  try {
    unwrap(value);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('unwrap returned a success');
}

function connection(answer: unknown): McpConnection {
  return {
    listTools: async () => [{ name: 'esh_status', inputSchema: {} }],
    call: async () => answer,
  };
}

async function execute(answer: unknown) {
  const invoke = vi.fn(async () => answer);
  const sdk = { search: async () => [], read: async () => record, invoke };
  const hub = new PrimeHub({ capabilities: [], sdk });
  const ticket = await hub.prepare({ target: 'sdk', name: capability.id, arguments: {} });
  const result = await hub.execute(ticket.id, ticket.digest);
  expect(invoke).toHaveBeenCalledTimes(1);
  return { result, requestId: ticket.requestId };
}

describe('unwrap of an MCP tool error', () => {
  it('keeps a plain sentence from the first text block', () => {
    expect(thrown(refusal(sentence))).toBe(sentence);
    const image = { type: 'image', data: '', mimeType: 'image/png' };
    const blocks = [image, ...content(sentence), ...content('second block')];
    expect(thrown({ isError: true, content: blocks })).toBe(sentence);
  });

  it.each(['error', 'reason', 'required'])('keeps the %s field of a JSON text block', field => {
    const text = JSON.stringify({ [field]: 'fixture.write' });
    expect(thrown(refusal(text))).toContain('fixture.write');
  });

  it.each([
    ['JSON that says ok', refusal('{"ok":true}')],
    ['blank text', refusal('  \n')],
    ['an empty content list', { isError: true, content: [] }],
    ['no content list', { isError: true }],
    ['a text block without text', { isError: true, content: [{ type: 'text' }] }],
  ])('still refuses %s', (_name, value) => {
    expect(thrown(value)).toBe(generic);
  });

  it.each(['42', 'null', '[]', '"quoted"'])('still refuses the JSON value %s', text => {
    expect(thrown(refusal(text))).toBe(text);
  });

  it.each(['error', 'reason', 'required'])('prefers its own %s field', field => {
    const message = thrown({ ...refusal(sentence), [field]: 'fixture.write' });
    expect(message).toContain('fixture.write');
    expect(message).not.toContain(sentence);
  });

  it('redacts and bounds the reason', () => {
    const name = ['api', 'key'].join('_');
    const reason = `Refused because ${name}=placeholder is not accepted. ${'x'.repeat(900)}`;
    for (const text of [reason, JSON.stringify({ error: reason })]) {
      const message = thrown(refusal(text));
      expect(message).toContain(`${name}=[REDACTED] is not accepted`);
      expect(message).not.toContain('placeholder');
      expect(message).toHaveLength(600);
    }
  });

  it('leaves answers without isError as they were', () => {
    expect(thrown({ content: content(sentence) })).toBe('Unrecognized MCP response');
    expect(unwrap({ content: content('{"ok":true,"answer":42}') })).toEqual({ ok: true, answer: 42 });
  });
});

describe('MCP tool error text in Prime', () => {
  it('is the ESH status detail', async () => {
    const hub = new PrimeHub({ capabilities: [], esh: connection(refusal(sentence)) });
    const { esh } = await hub.status();
    expect(esh.state).toBe('blocked');
    expect(esh.detail).toContain(sentence);
  });

  it('reaches the caller of the MCP gateway', async () => {
    const gateway = connectionGateway({ esh: connection(refusal(sentence)) });
    await expect(gateway.call('esh', 'esh_status', {})).rejects.toThrow(sentence);
  });

  it('explains why an SDK request could not be prepared', async () => {
    const invoke = vi.fn(async () => ({}));
    const sdk = { search: async () => [], read: async () => refusal(sentence), invoke };
    const hub = new PrimeHub({ capabilities: [], sdk });
    await expect(hub.prepare({ target: 'sdk', name: capability.id, arguments: {} }))
      .rejects.toThrow(sentence);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('leaves a reviewed SDK execution uncertain when the outcome is unknown', async () => {
    const { result, requestId } = await execute(refusal('SDK gate timed out; outcome unknown'));
    expect(result.state).toBe('uncertain');
    expect(result.detail).toContain(requestId);
  });

  it('blocks a reviewed SDK execution on an ordinary refusal', async () => {
    const { result } = await execute(refusal(sentence));
    expect(result.state).toBe('blocked');
    expect(result.detail).toContain(sentence);
  });

  it('does not call an answered request unsent', async () => {
    const { result } = await execute(refusal('Provider request limit reached'));
    expect(result).toMatchObject({ state: 'blocked', detail: 'Provider request limit reached' });
  });
});
