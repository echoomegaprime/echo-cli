import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspace } from '../src/code/workspace.js';
import { SessionStore } from '../src/code/sessions.js';
import { runTurn } from '../src/code/agent.js';
import type { Action } from '../src/code/model.js';

const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'echo-inspected-')); roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const workspace = new Workspace(root, [store.directory]);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'deep.ts'), 'export const deep = 1;\n');
  writeFileSync(join(root, 'main.ts'), 'export const answer = 42;\n');
  return { store, workspace, sessionId: store.create(workspace.root, 'fixture').id };
}
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
const scripted = (actions: Action[]) => ({ next: async () => actions.shift()! });

describe('inspected file names in a turn without a final answer', () => {
  it('names files by relative path at the step limit', async () => {
    const f = fixture();
    const result = await runTurn({ ...f, prompt: 'Inspect', maxSteps: 2, model: scripted([
      { action: 'read', path: 'src/deep.ts' },
      { action: 'read', path: 'main.ts' },
    ]) });
    expect(result.status).toBe('step_limit');
    expect(result.answer).toContain('I inspected 2 files this turn: src/deep.ts, main.ts.');
    expect(result.answer).not.toContain(f.workspace.root);
    expect(result.evidence.map(entry => entry.path)).toEqual(['src/deep.ts', 'main.ts']);
  });

  it('counts one file read under two spellings once', async () => {
    const f = fixture();
    const result = await runTurn({ ...f, prompt: 'Inspect', maxSteps: 2, model: scripted([
      { action: 'read', path: 'main.ts' },
      { action: 'read', path: './main.ts' },
    ]) });
    expect(result.status).toBe('step_limit');
    expect(result.answer).toContain('I inspected 1 file this turn:');
    expect(result.answer).toContain('main.ts');
    expect(result.answer).not.toContain(f.workspace.root);
    expect(result.evidence).toHaveLength(1);
  });

  it('names the file by relative path when interrupted between steps', async () => {
    const f = fixture(), controller = new AbortController();
    const result = await runTurn({ ...f, prompt: 'Inspect', signal: controller.signal,
      onEvent: () => controller.abort(),
      model: scripted([{ action: 'read', path: 'src/deep.ts' }]) });
    expect(result.status).toBe('interrupted');
    expect(result.answer).toContain('I had inspected: src/deep.ts.');
    expect(result.answer).not.toContain(f.workspace.root);
    expect(result.evidence.map(entry => entry.path)).toEqual(['src/deep.ts']);
  });

  it('names the file by relative path when interrupted during a model call', async () => {
    const f = fixture(), controller = new AbortController();
    let step = 0;
    const next = async (): Promise<Action> => {
      if (step++ > 0) controller.abort();
      return { action: 'read', path: 'src/deep.ts' };
    };
    const result = await runTurn({ ...f, prompt: 'Inspect', signal: controller.signal,
      model: { next } });
    expect(result.status).toBe('interrupted');
    expect(result.answer).toContain('I had inspected: src/deep.ts.');
    expect(result.answer).not.toContain(f.workspace.root);
    expect(result.evidence.map(entry => entry.path)).toEqual(['src/deep.ts']);
  });
});
