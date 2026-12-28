import { describe, expect, it } from 'vitest';
import { mcpPlugins } from '../src/code/tools/mcp-plugins.js';
import type { ToolEnvironment } from '../src/code/tools/types.js';
import type { McpConnection } from '../src/prime/hub.js';
import { connectionGateway } from '../src/prime/tools-bridge.js';

const items = [{ id: 'b', tags: ['x', 'y'] }, { id: 'a' }, 'plain', 3, null, [1, 2]];
const text = (value: string) => ({ type: 'text', text: value });
const mcp = (value: unknown) => ({ content: [text(JSON.stringify(value))] });

function gateway(answer: unknown) {
  const connection: McpConnection = {
    listTools: async () => [{ name: 'search', inputSchema: { type: 'object' } }],
    call: async () => answer,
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

describe('an MCP tool that answers with a JSON list', () => {
  it.each([
    ['items', items],
    ['one item', [{ id: 'a' }]],
    ['no items', []],
  ])('returns a list with %s from the gateway and mcp_plugins', async (_name, list) => {
    expect(await call(mcp(list))).toEqual(list);
    expect(await plugin(mcp(list))).toMatchObject({
      ok: true, connection: 'fixture', tool: 'search', result: list, untrusted: true,
    });
  });

  it('reads the first text block after another kind of block', async () => {
    const image = { type: 'image', data: '', mimeType: 'image/png' };
    const content = [image, text(JSON.stringify(items)), text('["second"]')];
    expect(await call({ content })).toEqual(items);
  });

  it.each([['items', items], ['no items', []]])('refuses isError with %s', async (_name, list) => {
    await expect(call({ ...mcp(list), isError: true })).rejects.toThrow();
    await expect(plugin({ ...mcp(list), isError: true })).rejects.toThrow();
  });
});

describe('other MCP tool answers', () => {
  it('still unwraps an object and an HTTP answer nested in it', async () => {
    const body = { ok: true, items };
    expect(await call(mcp(body))).toEqual(body);
    expect(await call(mcp({ status_code: 200, body: JSON.stringify(body) }))).toEqual(body);
  });

  it('still refuses text that is not JSON', async () => {
    await expect(call({ content: [text('[not a list')] })).rejects.toThrow();
  });

  it('still refuses an object that says ok is false with its reason', async () => {
    await expect(call(mcp({ ok: false, reason: 'index is offline' })))
      .rejects.toThrow('index is offline');
  });

  it('still returns an owner message with a JSON list in its content unchanged', async () => {
    const message = { role: 'assistant', content: [text(JSON.stringify(items))] };
    expect(await call(mcp(message))).toEqual(message);
  });
});
