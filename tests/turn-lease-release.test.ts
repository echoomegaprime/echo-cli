import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTurn } from '../src/code/agent.js';
import type { Action } from '../src/code/model.js';
import { SessionStore } from '../src/code/sessions.js';
import type { Session } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'echo-turn-lease-')); roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const workspace = new Workspace(root, [store.directory]);
  const sessionId = store.create(workspace.root, 'fixture').id;
  const file = join(store.directory, `${sessionId}.json`);
  return { store, workspace, sessionId, file, lock: `${file}.lock` };
}
type Fixture = ReturnType<typeof fixture>;
const final: Action = { action: 'final', content: 'Done' };
const scripted = (actions: Action[]) => ({ next: vi.fn(async () => actions.shift() ?? final) });
const turn = ({ store, workspace, sessionId }: Fixture, model = scripted([]), prompt = 'Inspect') =>
  runTurn({ store, workspace, sessionId, model, prompt, mode: 'propose' });
/** Refuses only the saves that match; the others reach the real store. */
function refuseSave(store: SessionStore, matches: (session: Session) => boolean) {
  const save = store.save.bind(store);
  return vi.spyOn(store, 'save').mockImplementation(session => {
    if (matches(session)) throw new Error('disk full');
    save(session);
  });
}
async function expectNormalTurn(f: Fixture) {
  expect((await turn(f)).status).toBe('completed');
  expect(f.store.get(f.sessionId).status).toBe('completed');
  expect(existsSync(f.lock)).toBe(false);
}
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

describe('session lease of a turn', () => {
  it('is released by a normal turn', async () => {
    await expectNormalTurn(fixture());
  });

  it.each<[string, (session: Session) => boolean]>([
    ['every save', () => true],
    ['only the last save with the status', session => session.status === 'completed'],
    ['only the save of the model answer', session => session.messages.length === 2],
  ])('is released and the turn rejects when %s fails', async (_name, matches) => {
    const f = fixture(), failure = refuseSave(f.store, matches);
    try { await expect(turn(f)).rejects.toThrow('disk full'); }
    finally { failure.mockRestore(); }
    expect(existsSync(f.lock)).toBe(false);
    await expectNormalTurn(f);
  });

  it('rejects instead of telling the model when a proposal cannot be saved', async () => {
    const f = fixture(), failure = refuseSave(f.store, session => session.proposals.length === 1);
    const model = scripted([{ action: 'propose', path: 'new.txt', content: 'text' }]);
    try { await expect(turn(f, model)).rejects.toThrow('disk full'); }
    finally { failure.mockRestore(); }
    expect(model.next).toHaveBeenCalledTimes(1);
    expect(f.store.get(f.sessionId).status).toBe('failed');
    expect(existsSync(f.lock)).toBe(false);
    await expectNormalTurn(f);
  });

  it('keeps the proposal limit a tool error that the model can answer', async () => {
    const f = fixture(), session = f.store.get(f.sessionId);
    const proposal = f.workspace.propose('old.txt', 'text');
    session.proposals = Array.from({ length: 100 }, () => proposal); f.store.save(session);
    const model = scripted([{ action: 'propose', path: 'new.txt', content: 'text' }]);
    expect((await turn(f, model)).status).toBe('completed');
    expect(model.next).toHaveBeenCalledTimes(2);
    expect(f.store.get(f.sessionId).messages[2].content).toContain('Proposal limit reached');
  });

  it('is released and the turn rejects when the session has reached its size limit', async () => {
    const f = fixture(), session = f.store.get(f.sessionId);
    session.messages = [{ role: 'user', content: 'x'.repeat(4 * 1024 * 1024 - 2000) }];
    f.store.save(session);
    await expect(turn(f, scripted([]), 'word '.repeat(1000))).rejects.toThrow('size limit');
    expect(existsSync(f.lock)).toBe(false);
    session.messages = []; f.store.save(session);
    await expectNormalTurn(f);
  });

  const damage: [string, (path: string) => void][] = [
    ['cut off', path => writeFileSync(path, '{"version":')],
    ['missing', path => rmSync(path)],
  ];
  it.each(damage)('is released when the file is %s before the turn', async (_name, apply) => {
    const f = fixture(), saved = readFileSync(f.file);
    apply(f.file);
    await expect(turn(f)).rejects.toThrow();
    expect(existsSync(f.lock)).toBe(false);
    writeFileSync(f.file, saved);
    await expectNormalTurn(f);
  });
  it.each(damage)('is released when the file is %s during the answer', async (_name, apply) => {
    const f = fixture(), saved = readFileSync(f.file);
    const model = { next: vi.fn(async () => { apply(f.file); return final; }) };
    await expect(turn(f, model)).rejects.toThrow();
    expect(model.next).toHaveBeenCalledTimes(1);
    expect(existsSync(f.lock)).toBe(false);
    writeFileSync(f.file, saved);
    await expectNormalTurn(f);
  });

  it('stays with another holder when the turn is refused', async () => {
    const f = fixture(), release = f.store.lease(f.sessionId), owner = readFileSync(f.lock, 'utf8');
    await expect(turn(f)).rejects.toThrow(/busy/);
    expect(readFileSync(f.lock, 'utf8')).toBe(owner);
    release();
    await expectNormalTurn(f);
  });
});
