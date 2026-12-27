import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from '../src/code/sessions.js';
import type { Session } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];
function fixture(status: Session['status']) {
  const root = mkdtempSync(join(tmpdir(), 'echo-approve-status-')); roots.push(root);
  const project = join(root, 'project'); mkdirSync(project);
  const ws = new Workspace(project), store = new SessionStore(join(root, 'sessions'));
  const session = store.create(project, 'local'); session.status = status; store.save(session);
  writeFileSync(join(project, 'a.txt'), 'old\r\n');
  const proposal = ws.propose('a.txt', 'new\r\n'); store.addProposal(session.id, proposal);
  return { ws, store, id: session.id, proposal, file: join(project, 'a.txt') };
}
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

describe('session status after approval', () => {
  it('completes the session once its only pending proposal is approved', () => {
    const { ws, store, id, proposal, file } = fixture('pending_approval');
    store.approve(id, proposal.id, ws);
    expect(readFileSync(file, 'utf8')).toBe('new\r\n');
    expect(store.get(id).proposals[0].status).toBe('applied');
    expect(store.get(id).status).toBe('completed');
    expect(store.list()[0]).toMatchObject({ id, status: 'completed', pending: 0 });
  });
  it('keeps waiting for approval while another proposal is pending', () => {
    const { ws, store, id, proposal } = fixture('pending_approval');
    const second = ws.propose('b.txt', 'b'); store.addProposal(id, second);
    store.approve(id, proposal.id, ws);
    expect(store.list()[0]).toMatchObject({ status: 'pending_approval', pending: 1 });
    store.approve(id, second.id, ws);
    expect(store.list()[0]).toMatchObject({ status: 'completed', pending: 0 });
  });
  it('keeps the proposal and session pending when the file changed since review', () => {
    const { ws, store, id, proposal, file } = fixture('pending_approval');
    writeFileSync(file, 'concurrent');
    expect(() => store.approve(id, proposal.id, ws)).toThrow();
    expect(readFileSync(file, 'utf8')).toBe('concurrent');
    expect(store.get(id).proposals[0].status).toBe('pending');
    expect(store.list()[0]).toMatchObject({ status: 'pending_approval', pending: 1 });
  });
  it.each(['idle', 'failed', 'step_limit', 'interrupted'] as const)('leaves %s unchanged', status => {
    const { ws, store, id, proposal } = fixture(status);
    store.approve(id, proposal.id, ws);
    expect(store.get(id).proposals[0].status).toBe('applied');
    expect(store.get(id).status).toBe(status);
  });
  it('does not change the session status on revert', () => {
    const { ws, store, id, proposal, file } = fixture('step_limit');
    store.approve(id, proposal.id, ws);
    const saved = store.get(id); saved.status = 'pending_approval'; store.save(saved);
    store.revert(id, proposal.id, ws);
    expect(readFileSync(file, 'utf8')).toBe('old\r\n');
    expect(store.get(id).proposals[0].status).toBe('reverted');
    expect(store.get(id).status).toBe('pending_approval');
  });
});
