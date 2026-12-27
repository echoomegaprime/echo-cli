import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from '../src/code/sessions.js';
import type { Session } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];
/** A session journal as an approval leaves it when the process stops before the final save. */
function fixture(status: Session['status'], content: string) {
  const root = mkdtempSync(join(tmpdir(), 'echo-recover-status-')); roots.push(root);
  const project = join(root, 'project'), file = join(project, 'a.txt'); mkdirSync(project);
  const ws = new Workspace(project), store = new SessionStore(join(root, 'sessions'));
  writeFileSync(file, 'old\r\n');
  const { id } = store.create(project, 'local');
  store.addProposal(id, ws.propose('a.txt', 'new\r\n'));
  const session = store.get(id);
  session.status = status; session.proposals[0].status = 'applying'; store.save(session);
  writeFileSync(file, content);
  return { ws, store, id, file };
}
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

describe('session status after recovering an interrupted approval', () => {
  it('completes the session once its only proposal turns out to be applied', () => {
    const { ws, store, id, file } = fixture('pending_approval', 'new\r\n');
    const recovered = store.recover(id, ws);
    expect(recovered.status).toBe('completed');
    expect(recovered.proposals[0].status).toBe('applied');
    expect(store.get(id).status).toBe('completed');
    expect(store.get(id).proposals[0].status).toBe('applied');
    expect(store.list()[0]).toMatchObject({ id, status: 'completed', pending: 0 });
    expect(readFileSync(file, 'utf8')).toBe('new\r\n');
  });
  it('keeps waiting for approval when the file was not written yet', () => {
    const { ws, store, id, file } = fixture('pending_approval', 'old\r\n');
    expect(store.recover(id, ws).status).toBe('pending_approval');
    expect(store.get(id).proposals[0].status).toBe('pending');
    expect(store.list()[0]).toMatchObject({ status: 'pending_approval', pending: 1 });
    expect(readFileSync(file, 'utf8')).toBe('old\r\n');
  });
  it('keeps waiting for approval while another proposal is pending', () => {
    const { ws, store, id } = fixture('pending_approval', 'new\r\n');
    const second = ws.propose('b.txt', 'b'); store.addProposal(id, second);
    expect(store.recover(id, ws).status).toBe('pending_approval');
    expect(store.get(id).proposals.map(p => p.status)).toEqual(['applied', 'pending']);
    expect(store.list()[0]).toMatchObject({ status: 'pending_approval', pending: 1 });
    store.approve(id, second.id, ws);
    expect(store.list()[0]).toMatchObject({ status: 'completed', pending: 0 });
  });
  it.each([
    ['running', 'interrupted'], ['idle', 'idle'], ['failed', 'failed'],
    ['step_limit', 'step_limit'], ['interrupted', 'interrupted'],
  ] as const)('recovers a session with the status %s as %s', (status, expected) => {
    const { ws, store, id } = fixture(status, 'new\r\n');
    expect(store.recover(id, ws).status).toBe(expected);
    expect(store.get(id).status).toBe(expected);
    expect(store.get(id).proposals[0].status).toBe('applied');
  });
  it('changes nothing when the file matches neither version', () => {
    const { ws, store, id, file } = fixture('pending_approval', 'concurrent');
    expect(() => store.recover(id, ws)).toThrow();
    expect(store.get(id).status).toBe('pending_approval');
    expect(store.get(id).proposals[0].status).toBe('applying');
    expect(readFileSync(file, 'utf8')).toBe('concurrent');
  });
});
