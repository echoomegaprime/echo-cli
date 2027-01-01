import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dispatchMcp } from '../src/code/mcp.js';
import { Workspace } from '../src/code/workspace.js';

const NOTICE = { searchIncomplete: true };
const SIX_LEVELS = 'a/b/c/d/e/f';
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const numbered = (count: number, prefix = 'file') =>
  Array.from({ length: count }, (_, i) => `${prefix}-${String(i + 1).padStart(3, '0')}.txt`);
const filled = (names: string[], text: string): Record<string, string> =>
  Object.fromEntries(names.map(name => [name, text]));
const matchesIn = (names: string[]) => names.map(path => ({ path, line: 1, text: 'needle' }));

function workspaceWith(files: Record<string, string>): Workspace {
  const root = mkdtempSync(join(tmpdir(), 'echo-mcp-cut-'));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return new Workspace(root);
}

async function call(workspace: Workspace, name: string, args: Record<string, unknown>) {
  const response = await dispatchMcp({
    jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args },
  }, workspace, { initialized: true });
  return (response as {
    result: { isError?: boolean; content: { type: string; text: string }[] };
  }).result;
}

/** The parsed answer of a call that was not refused. */
async function value(workspace: Workspace, name: string, args: Record<string, unknown>) {
  const result = await call(workspace, name, args);
  expect(result).not.toHaveProperty('isError');
  expect(result.content[0].type).toBe('text');
  return JSON.parse(result.content[0].text) as unknown;
}

describe('echo_code_list', () => {
  it('ends with the number of visible entries that were left out', async () => {
    const names = numbered(163);
    const workspace = workspaceWith(filled([...names, '.env', '.env.local'], 'text\n'));
    const first = names.slice(0, 150);
    expect(await value(workspace, 'echo_code_list', {}))
      .toEqual([...first, { visibleEntriesLeftOut: 13 }]);
    expect(workspace.list()).toEqual(first);
  });

  it('does the same for a subfolder', async () => {
    const names = numbered(151);
    const workspace = workspaceWith(filled(names.map(name => `many/${name}`), 'text\n'));
    expect(await value(workspace, 'echo_code_list', { path: 'many' }))
      .toEqual([...names.slice(0, 150), { visibleEntriesLeftOut: 1 }]);
    expect(await value(workspace, 'echo_code_list', {})).toEqual(['many']);
  });

  it.each([0, 3, 150])('stays a plain array for %i visible entries', async count => {
    const names = numbered(count);
    const workspace = workspaceWith(filled([...names, '.env'], 'text\n'));
    expect(await value(workspace, 'echo_code_list', { path: '.' })).toEqual(names);
  });

  it.each(['../outside', '.env', 'missing', '', null, 5])('refuses the path %j', async path => {
    const workspace = workspaceWith({ '.env': 'text\n' });
    expect(await call(workspace, 'echo_code_list', { path })).toMatchObject({ isError: true });
  });
});

describe('echo_code_search', () => {
  const search = (workspace: Workspace) => value(workspace, 'echo_code_search', { query: 'needle' });

  it('ends with a notice when there are more than 40 matches', async () => {
    const names = numbered(41);
    const workspace = workspaceWith(filled(names, 'needle\n'));
    const first = matchesIn(names.slice(0, 40));
    expect(await search(workspace)).toEqual([...first, NOTICE]);
    expect(workspace.search('needle')).toEqual(first);
  });

  it('holds only the notice when the match lies beyond 500 entries', async () => {
    const workspace = workspaceWith({
      ...filled(numbered(500), 'text\n'), 'zone.txt': 'needle\n',
    });
    expect(await search(workspace)).toEqual([NOTICE]);
    expect(workspace.search('needle')).toEqual([]);
  });

  it('ends with a notice when a folder is more than six levels deep', async () => {
    const workspace = workspaceWith({
      [`${SIX_LEVELS}/g/deep.txt`]: 'needle\n', 'zone.txt': 'needle\n',
    });
    expect(await search(workspace)).toEqual([...matchesIn(['zone.txt']), NOTICE]);
  });

  it('stays a plain array for exactly 40 matches', async () => {
    const names = numbered(40, 'a');
    const workspace = workspaceWith({
      ...filled(names, 'needle\n'), ...filled(numbered(5), 'text\n'),
    });
    expect(await search(workspace)).toEqual(matchesIn(names));
  });

  it('stays a plain array when the deepest folder is six levels down', async () => {
    const path = `${SIX_LEVELS}/deep.txt`;
    expect(await search(workspaceWith({ [path]: 'needle\n' }))).toEqual(matchesIn([path]));
  });

  it('is an empty array when none of exactly 500 entries matches', async () => {
    expect(await search(workspaceWith(filled(numbered(500), 'text\n')))).toEqual([]);
  });

  it.each(['', 'x'.repeat(201), null])('refuses an invalid query', async query => {
    const workspace = workspaceWith({ 'a.txt': 'needle\n' });
    expect(await call(workspace, 'echo_code_search', { query })).toMatchObject({ isError: true });
  });
});
