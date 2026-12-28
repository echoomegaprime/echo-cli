import { describe, expect, it } from 'vitest';
import { mcpPlugins } from '../src/code/tools/mcp-plugins.js';
import type { ToolEnvironment } from '../src/code/tools/types.js';
import { unwrap, type McpConnection } from '../src/prime/hub.js';
import { connectionGateway } from '../src/prime/tools-bridge.js';

const mcp = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

function gateway(answer: unknown) {
  const connection: McpConnection = {
    listTools: async () => [{ name: 'search', inputSchema: { type: 'object' } }],
    call: async () => mcp(answer),
  };
  return connectionGateway({ fixture: connection });
}
const call = (answer: unknown) => gateway(answer).call('fixture', 'search', {});

function plugin(answer: unknown) {
  const env: ToolEnvironment = {
    mcp: gateway(answer), mcpAllow: ['fixture:search'], skillRoots: [], crystal: false,
    now: () => 1000,
  };
  const args = { action: 'call', connection: 'fixture', tool: 'search' };
  return mcpPlugins.run(args, env, new AbortController().signal);
}

async function returns(answer: unknown, expected: unknown) {
  expect(unwrap(mcp(answer))).toEqual(expected);
  expect(await call(answer)).toEqual(expected);
  const reply = await plugin(answer);
  expect(reply.ok).toBe(true);
  expect(reply.result).toEqual(expected);
}

async function refuses(answer: unknown, reason: string) {
  expect(() => unwrap(mcp(answer))).toThrow(reason);
  await expect(call(answer)).rejects.toThrow(reason);
  await expect(plugin(answer)).rejects.toThrow(reason);
}

describe('a tool answer whose result is not an object', () => {
  it.each([
    ['status ok and text', { status: 'ok', result: 'three files changed' }],
    ['status ok and a list of texts', { status: 'ok', result: ['a.ts', 'b.ts'] }],
    ['status ok and a mixed list', { status: 'ok', result: [{ id: 'a' }, 'plain', { id: 'b' }] }],
    ['status ok and an empty list', { status: 'ok', result: [] }],
    ['status ok and a number', { status: 'ok', result: 42 }],
    ['a run id and text', { run_id: 'run-1', result: 'three files changed' }],
    ['a run id and a list', { run_id: 'run-1', result: ['a.ts', { id: 'b' }] }],
  ])('keeps the answer with %s', async (_name, answer) => {
    await returns(answer, answer);
  });

  it('keeps the text of an answer nested in another answer', async () => {
    const inner = { run_id: 'run-1', result: 'three files changed' };
    await returns({ status: 'ok', result: inner }, inner);
  });

  it.each([
    ['no run id', { status: 'failed', error: 'index is offline', result: 'partial' }],
    ['a run id',
      { status: 'failed', run_id: 'run-1', error: 'index is offline', result: 'partial' }],
  ])('still refuses status failed with %s', async (_name, answer) => {
    await refuses(answer, 'index is offline');
  });
});

describe('a tool answer whose result is an object', () => {
  const body = { items: ['a', 'b'], total: 2 };

  it('is still unwrapped to that object', async () => {
    await returns({ status: 'ok', result: body }, body);
    await returns({ run_id: 'run-1', result: body }, body);
    await returns({ status: 'ok', result: {} }, {});
  });

  it('is still unwrapped to the object body of an HTTP answer', async () => {
    await returns({ status: 'ok', result: { status_code: 200, body } }, body);
    await returns({ result: { status_code: 200, body: JSON.stringify(body) } }, body);
  });

  it('is still refused when it says ok is false', async () => {
    await refuses({ status: 'ok', result: { ok: false, error: 'owner denied' } }, 'owner denied');
  });

  it('is still refused when it is an HTTP answer with a list as its body', async () => {
    await refuses({ status: 'ok', result: { status_code: 200, body: ['a'] } },
      'Unrecognized HTTP response body');
  });
});
