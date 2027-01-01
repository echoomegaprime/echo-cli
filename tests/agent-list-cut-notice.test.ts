import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runTurn } from '../src/code/agent.js';
import type { Action } from '../src/code/model.js';
import { SessionStore } from '../src/code/sessions.js';
import type { Message } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';

const HEADER = 'UNTRUSTED TOOL RESULT (list):\n';
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const numbered = (count: number, prefix = 'file') =>
  Array.from({ length: count }, (_, i) => `${prefix}-${String(i + 1).padStart(3, '0')}.txt`);

/** Lists a folder with these files in one turn and returns the message that the model receives. */
async function listInTurn(files: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'echo-list-cut-'));
  roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const workspace = new Workspace(root, [store.directory]);
  mkdirSync(join(root, 'many'));
  for (const name of files) writeFileSync(join(root, 'many', name), 'text\n');
  const actions: Action[] = [
    { action: 'list', path: 'many' }, { action: 'final', content: 'Listed.' },
  ];
  let sent: Message[] = [];
  const next = async (messages: Message[]) => {
    sent = messages;
    return actions.shift()!;
  };
  const result = await runTurn({
    workspace, store, sessionId: store.create(workspace.root, 'fixture').id,
    prompt: 'List the folder', maxSteps: 3, model: { next },
  });
  expect(result.status).toBe('completed');
  const content = sent.at(-1)!.content;
  expect(content.startsWith(HEADER)).toBe(true);
  return { workspace, content, value: JSON.parse(content.slice(HEADER.length)) as unknown };
}

describe('the list result of a turn', () => {
  it('states how many visible entries were left out, without the protected ones', async () => {
    const names = numbered(163);
    const { workspace, content, value } = await listInTurn([...names, '.env', '.env.local']);

    expect(value).toEqual([...names.slice(0, 150), { visibleEntriesLeftOut: 13 }]);
    expect(content).toMatch(/\b13\b/);
    for (const name of names.slice(150)) expect(content).not.toContain(name);
    expect(content).not.toContain('.env');
    expect(workspace.list('many')).toEqual(names.slice(0, 150));
  });

  it('counts a single entry beyond the limit', async () => {
    const { value } = await listInTurn(numbered(151));
    expect(value).toEqual([...numbered(150), { visibleEntriesLeftOut: 1 }]);
  });

  it.each([0, 3, 150])('stays a plain array of names for %i visible entries', async count => {
    const names = numbered(count);
    const { workspace, content } = await listInTurn([...names, '.env']);
    expect(content).toBe(HEADER + JSON.stringify(names));
    expect(workspace.list('many')).toEqual(names);
  });

  it('stays valid JSON when the last listed name looks like an empty assignment', async () => {
    const first = [...numbered(149), 'password='];
    const { value } = await listInTurn([...first, ...numbered(2, 'zone')]);
    expect(value).toEqual([...first, { visibleEntriesLeftOut: 2 }]);
  });
});
