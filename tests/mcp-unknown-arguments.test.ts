import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dispatchMcp } from '../src/code/mcp.js';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function call(params: Record<string, unknown>) {
  const root = mkdtempSync(join(tmpdir(), 'echo-mcp-unknown-arguments-'));
  roots.push(root);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'inner.txt'), 'needle inside\n');
  writeFileSync(join(root, 'top.txt'), 'needle at the top\n');
  return dispatchMcp({
    jsonrpc: '2.0', id: 7, method: 'tools/call', params,
  }, new Workspace(root), { initialized: true });
}

async function expectRefusal(name: string, args: unknown) {
  const response = await call({ name, arguments: args });
  expect(response).toEqual({
    jsonrpc: '2.0', id: 7,
    result: {
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('Tool refused') }],
    },
  });
  expect(JSON.stringify(response)).not.toMatch(/src|inner|top|needle/);
}

/** The parsed answer of a call that was not refused. */
async function value(params: Record<string, unknown>) {
  const response = await call(params) as {
    id: number; result: { isError?: boolean; content: { type: string; text: string }[] };
  };
  expect(response.id).toBe(7);
  expect(response.result).not.toHaveProperty('isError');
  return JSON.parse(response.result.content[0].text) as unknown;
}

describe('arguments outside the input schema', () => {
  it.each([
    ['echo_code_list', { directory: 'src' }],
    ['echo_code_list', { path: 'src', depth: 1 }],
    ['echo_code_list', { query: 'needle' }],
    ['echo_code_list', { constructor: 'src' }],
    ['echo_code_list', JSON.parse('{"__proto__":{"path":"src"}}')],
    ['echo_code_read', { path: 'top.txt', line: 1 }],
    ['echo_code_search', { query: 'needle', path: 'src' }],
  ])('%s refuses %j', expectRefusal);

  it.each([
    ['a list', ['src']],
    ['an empty list', []],
    ['a text', 'src'],
    ['an empty text', ''],
    ['a number', 5],
    ['the number zero', 0],
    ['the value false', false],
  ])('echo_code_list refuses %s in place of an object', async (_label, args) => {
    await expectRefusal('echo_code_list', args);
  });
});

describe('arguments within the input schema', () => {
  it.each([
    ['absent', {}],
    ['null', { arguments: null }],
    ['an empty object', { arguments: {} }],
  ])('echo_code_list lists the root when arguments is %s', async (_label, params) => {
    expect(await value({ name: 'echo_code_list', ...params })).toEqual(['src', 'top.txt']);
  });

  it('echo_code_list lists a folder when only path is given', async () => {
    expect(await value({ name: 'echo_code_list', arguments: { path: 'src' } }))
      .toEqual(['inner.txt']);
  });

  it('echo_code_read answers when only path is given', async () => {
    expect(await value({ name: 'echo_code_read', arguments: { path: 'top.txt' } }))
      .toBe('needle at the top\n');
  });

  it('echo_code_search answers when only query is given', async () => {
    expect(await value({ name: 'echo_code_search', arguments: { query: 'needle' } })).toEqual([
      { path: 'src/inner.txt', line: 1, text: 'needle inside' },
      { path: 'top.txt', line: 1, text: 'needle at the top' },
    ]);
  });
});
