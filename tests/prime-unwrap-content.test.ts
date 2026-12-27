import { describe, expect, it } from 'vitest';
import { PrimeHub, unwrap } from '../src/prime/hub.js';

const http = (body: unknown) => ({ status_code: 200, body });
const text = (value: string) => ({ type: 'text', text: value });
const mcp = (value: unknown) => ({ content: [text(JSON.stringify(value))] });
const message = {
  id: 'msg_fixture', type: 'message', role: 'assistant',
  content: [text('The answer is ordinary prose.')], stop_reason: 'end_turn',
};
const toolUse = {
  type: 'message', role: 'assistant',
  content: [{ type: 'tool_use', id: 'call_fixture', name: 'lookup', input: { q: 'x' } }],
};

const transports: [string, (body: unknown) => unknown][] = [
  ['an object HTTP body', http],
  ['a JSON-string HTTP body', body => http(JSON.stringify(body))],
  ['one outer MCP text block', mcp],
  ['an HTTP answer inside an MCP text block', body => mcp(http(JSON.stringify(body)))],
];

describe.each(transports)('owner content list in %s', (_name, wrap) => {
  it.each([
    ['prose', message],
    ['only a tool use block', toolUse],
    ['an empty list', { role: 'assistant', content: [] }],
    ['a JSON number', { role: 'assistant', content: [text('42')] }],
    ['a JSON null', { role: 'assistant', content: [text('null')] }],
    ['a JSON array', { role: 'assistant', content: [text('[1,2]')] }],
  ])('returns a message with %s unchanged', (_case, body) => {
    expect(unwrap(wrap(body))).toEqual(body);
  });

  it.each([
    [{ ok: false, error: 'owner denied' }],
    [{ status: 'failed', error: 'owner denied' }],
    [{ isError: true, error: 'owner denied' }],
  ])('still refuses a prose message that says %j', flags => {
    expect(() => unwrap(wrap({ ...message, ...flags }))).toThrow('owner denied');
  });

  it('still decodes a JSON object in the first text block', () => {
    expect(unwrap(wrap(mcp({ ok: true, answer: 42 })))).toEqual({ ok: true, answer: 42 });
    expect(() => unwrap(wrap(mcp({ ok: false, error: 'owner denied' }))))
      .toThrow('owner denied');
  });
});

describe('outermost MCP content list', () => {
  it('still refuses prose and a list without text', () => {
    expect(() => unwrap(message)).toThrow('Unrecognized MCP response');
    expect(() => unwrap(toolUse)).toThrow('Unrecognized MCP response');
  });

  it('still decodes a JSON object', () => {
    expect(unwrap(mcp({ ok: true, answer: 42 }))).toEqual({ ok: true, answer: 42 });
  });

  it('keeps the nesting limit for a message answer', () => {
    let value: unknown = message;
    for (let i = 0; i < 7; i++) value = http(value);
    expect(unwrap(value)).toEqual(message);
    expect(() => unwrap(http(value))).toThrow('Response nesting exceeds owner contract');
  });
});

describe('Prime execution of a message answer', () => {
  it.each(transports)('returns the message from %s', async (_name, wrap) => {
    const cap = { id: 'echo.fixture.run', registered: true, health: 'green',
      category: 'fixture', description: 'local-only fixture' };
    const hub = new PrimeHub({
      capabilities: [cap],
      sdk: {
        search: async () => [],
        read: async () => ({ registration_state: 'registered', capability: { id: cap.id } }),
        invoke: async () => wrap(message),
      },
    });
    const ticket = await hub.prepare({ target: 'sdk', name: cap.id, arguments: {} });
    const outcome = await hub.execute(ticket.id, ticket.digest);
    expect(outcome.state).toBe('returned');
    expect(outcome.result).toEqual(message);
  });
});
