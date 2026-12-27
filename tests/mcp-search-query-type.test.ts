import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatchMcp } from '../src/code/mcp.js';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function search(args: Record<string, unknown>) {
  const root = mkdtempSync(join(tmpdir(), 'echo-mcp-search-query-'));
  roots.push(root);
  // Every converted value below has a matching line, so a converted query would return matches.
  writeFileSync(join(root, 'notes.txt'), 'first line\nstatus 404 not found\ntrue or false\n');
  return dispatchMcp({
    jsonrpc: '2.0', id: 7, method: 'tools/call',
    params: { name: 'echo_code_search', arguments: args },
  }, new Workspace(root), { initialized: true });
}

describe('echo_code_search query type', () => {
  it.each([
    ['a number', { query: 404 }],
    ['the number zero', { query: 0 }],
    ['the value true', { query: true }],
    ['the value false', { query: false }],
    ['a list holding one string', { query: ['404'] }],
    ['an empty list', { query: [] }],
    ['a missing query', {}],
    ['an empty query', { query: '' }],
  ])('refuses %s with a normal result', async (_label, args) => {
    expect(await search(args)).toEqual({
      jsonrpc: '2.0', id: 7,
      result: {
        isError: true,
        content: [{ type: 'text', text: expect.stringContaining('Tool refused') }],
      },
    });
  });

  it('finds the same characters when they are sent as text', async () => {
    const response = await search({ query: '404' }) as {
      id: number; result: { isError?: boolean; content: { text: string }[] };
    };
    expect(response.id).toBe(7);
    expect(response.result).not.toHaveProperty('isError');
    expect(JSON.parse(response.result.content[0].text)).toEqual([
      { path: 'notes.txt', line: 2, text: 'status 404 not found' },
    ]);
  });
});
