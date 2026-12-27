import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspace } from '../src/code/workspace.js';
import { SessionStore } from '../src/code/sessions.js';
import { runTurn } from '../src/code/agent.js';
import type { Action } from '../src/code/model.js';

const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'echo-read-alias-')); roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const workspace = new Workspace(root, [store.directory]);
  writeFileSync(join(root, 'main.txt'), 'before\n');
  return { root, store, workspace, sessionId: store.create(workspace.root, 'fixture').id };
}
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
const scripted = (actions: Action[]) => ({ next: async () => actions.shift()! });

describe('read-before-edit path aliases', () => {
  it.each([
    ['./main.txt', 'main.txt'],
    ['main.txt', './main.txt'],
  ])('stages a proposal when read and propose use %s then %s', async (readPath, proposePath) => {
    const f = fixture();
    const result = await runTurn({ ...f, mode: 'propose', prompt: 'Update main.txt', model: scripted([
      { action: 'read', path: readPath },
      { action: 'propose', path: proposePath, content: 'after\n' },
    ]) });
    expect(result.status).toBe('pending_approval');
    expect(f.store.get(f.sessionId).proposals).toHaveLength(1);
    expect(readFileSync(join(f.root, 'main.txt'), 'utf8')).toBe('before\n');
  });

  it('still refuses an unread or changed file and keeps the source unchanged', async () => {
    const f = fixture();
    const result = await runTurn({ ...f, mode: 'propose', prompt: 'Update main.txt', model: scripted([
      { action: 'propose', path: 'main.txt', content: 'after\n' },
      { action: 'final', content: 'No edit staged.' },
    ]) });
    expect(result.status).toBe('completed');
    expect(f.store.get(f.sessionId).proposals).toHaveLength(0);
    expect(readFileSync(join(f.root, 'main.txt'), 'utf8')).toBe('before\n');

    writeFileSync(join(f.root, 'main.txt'), 'changed\n');
    let step = 0;
    const changed = await runTurn({ ...f, mode: 'propose', prompt: 'Update main.txt again', model: { next: async () => {
      if (step++ === 0) return { action: 'read', path: './main.txt' };
      if (step === 2) { writeFileSync(join(f.root, 'main.txt'), 'changed again\n'); return { action: 'propose', path: 'main.txt', content: 'after\n' }; }
      return { action: 'final', content: 'The file changed.' };
    } } });
    expect(changed.status).toBe('completed');
    expect(f.store.get(f.sessionId).proposals).toHaveLength(0);
    expect(readFileSync(join(f.root, 'main.txt'), 'utf8')).toBe('changed again\n');
  });

  it('does not match a read of a different file', async () => {
    const f = fixture();
    writeFileSync(join(f.root, 'other.txt'), 'before\n');
    await runTurn({ ...f, mode: 'propose', prompt: 'Update main.txt', model: scripted([
      { action: 'read', path: './other.txt' },
      { action: 'propose', path: 'main.txt', content: 'after\n' },
      { action: 'final', content: 'The target was unread.' },
    ]) });
    expect(f.store.get(f.sessionId).proposals).toHaveLength(0);
  });
});
