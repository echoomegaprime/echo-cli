import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runTurn } from '../src/code/agent.js';
import type { Action } from '../src/code/model.js';
import { SessionStore } from '../src/code/sessions.js';
import type { Message } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';

const HEADER = 'UNTRUSTED TOOL RESULT (search):\n';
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

/** Searches for needle in one turn and returns the message that the model receives. */
async function searchInTurn(files: Record<string, string>, folders: string[] = []) {
  const root = mkdtempSync(join(tmpdir(), 'echo-search-cut-'));
  roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const workspace = new Workspace(root, [store.directory]);
  for (const folder of folders) mkdirSync(join(root, folder), { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const actions: Action[] = [
    { action: 'search', query: 'needle' }, { action: 'final', content: 'Searched.' },
  ];
  let sent: Message[] = [];
  const next = async (messages: Message[]) => {
    sent = messages;
    return actions.shift()!;
  };
  const result = await runTurn({
    workspace, store, sessionId: store.create(workspace.root, 'fixture').id,
    prompt: 'Search the workspace', maxSteps: 3, model: { next },
  });
  expect(result.status).toBe('completed');
  const content = sent.at(-1)!.content;
  expect(content.startsWith(HEADER)).toBe(true);
  return { workspace, content, value: JSON.parse(content.slice(HEADER.length)) as unknown };
}

describe('the search result of a turn that stopped at a limit', () => {
  it('ends with a notice when more than 40 files match', async () => {
    const names = numbered(41);
    const { workspace, value } = await searchInTurn(filled(names, 'needle\n'));
    const first = matchesIn(names.slice(0, 40));
    expect(value).toEqual([...first, NOTICE]);
    expect(workspace.search('needle')).toEqual(first);
  });

  it('ends with a notice when more than 40 lines of one file match', async () => {
    const { workspace, value } = await searchInTurn({ 'one.txt': 'needle\n'.repeat(41) });
    const first = Array.from({ length: 40 }, (_, i) => (
      { path: 'one.txt', line: i + 1, text: 'needle' }));
    expect(value).toEqual([...first, NOTICE]);
    expect(workspace.search('needle')).toEqual(first);
  });

  it('holds only the notice when the match lies beyond 500 entries', async () => {
    const files = { ...filled(numbered(500), 'text\n'), 'zone.txt': 'needle\n' };
    const { workspace, value } = await searchInTurn(files);
    expect(value).toEqual([NOTICE]);
    expect(workspace.search('needle')).toEqual([]);
  });

  it('counts an entry inside the folder that is entry 500', async () => {
    const files = { ...filled(numbered(499), 'text\n'), 'zone/late.txt': 'needle\n' };
    expect((await searchInTurn(files)).value).toEqual([NOTICE]);
  });

  it('has the notice when 40 matches are followed by more than 500 entries', async () => {
    const names = numbered(40, 'a');
    const files = { ...filled(names, 'needle\n'), ...filled(numbered(461), 'text\n') };
    expect((await searchInTurn(files)).value).toEqual([...matchesIn(names), NOTICE]);
  });

  it('holds only the notice when the match lies more than six folders deep', async () => {
    const { workspace, value } = await searchInTurn({ [`${SIX_LEVELS}/g/deep.txt`]: 'needle\n' });
    expect(value).toEqual([NOTICE]);
    expect(workspace.search('needle')).toEqual([]);
  });

  it('still searches the entries after a folder that is too deep', async () => {
    const files = { [`${SIX_LEVELS}/g/deep.txt`]: 'needle\n', 'zone.txt': 'needle\n' };
    expect((await searchInTurn(files)).value).toEqual([...matchesIn(['zone.txt']), NOTICE]);
  });
});

describe('the search result of a turn that searched everything', () => {
  const plain = (names: string[]) => HEADER + JSON.stringify(matchesIn(names));

  it('is an empty array when none of exactly 500 entries matches', async () => {
    expect((await searchInTurn(filled(numbered(500), 'text\n'))).content).toBe(plain([]));
  });

  it('is a plain array when entry 500 is an empty folder', async () => {
    const files = filled(numbered(499), 'text\n');
    expect((await searchInTurn(files, ['zone'])).content).toBe(plain([]));
  });

  it('is a plain array when the deepest folder is six levels down', async () => {
    const path = `${SIX_LEVELS}/deep.txt`;
    expect((await searchInTurn({ [path]: 'needle\n' })).content).toBe(plain([path]));
  });

  it('is a plain array for exactly 40 matches before files that do not match', async () => {
    const names = numbered(40, 'a');
    const files = { ...filled(names, 'needle\n'), ...filled(numbered(5), 'text\n') };
    expect((await searchInTurn(files)).content).toBe(plain(names));
  });

  it('leaves out protected and binary files without a notice', async () => {
    const files = { '.env': 'needle\n', 'data.bin': 'needle\0\n', 'main.txt': 'needle\n' };
    expect((await searchInTurn(files)).content).toBe(plain(['main.txt']));
  });

  it('does not count protected files among the 500 entries', async () => {
    const files = { ...filled(numbered(500), 'text\n'), '.env': 'needle\n' };
    expect((await searchInTurn(files)).content).toBe(plain([]));
  });
});
