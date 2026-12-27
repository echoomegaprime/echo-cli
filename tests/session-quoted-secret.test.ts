import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { runTurn } from '../src/code/agent.js';
import { SessionStore } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';
import { SharedChat } from '../src/prime/chat.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'quoted-secret-'));
  roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  return { root, store, workspace: new Workspace(root, [store.directory]) };
}

describe('session redaction at the message boundary', () => {
  it('keeps a quoted secret action valid and preserves following text', async () => {
    const { root, store, workspace } = setup();
    const session = store.create(root, 'fixture');
    const secret = `sample-${'x'.repeat(8)}`;
    const result = await runTurn({
      workspace, store, sessionId: session.id, prompt: 'answer',
      model: { next: async () => ({ action: 'final', content: `Use password = "${secret}" then visit https://example.test/after.` }) },
    });

    expect(result.status).toBe('completed');
    const last = store.get(session.id).messages.at(-1)!;
    expect(last.role).toBe('assistant');
    expect(JSON.parse(last.content)).toEqual({
      action: 'final', content: 'Use password = "[REDACTED]" then visit https://example.test/after.',
    });
    expect(last.content).not.toContain(secret);
  });

  it('keeps a pre-redacted quoted value valid', () => {
    const { root, store } = setup();
    const session = store.create(root, 'fixture');
    store.append(session.id, { role: 'assistant', content: JSON.stringify({ action: 'final', content: 'password = "[REDACTED]" and then more text' }) });
    const message = store.get(session.id).messages.at(-1)!;
    expect(JSON.parse(message.content).content).toBe('password = "[REDACTED]" and then more text');
  });

  it('redacts plain assignments and leaves ordinary quoted messages unchanged', () => {
    const { root, store } = setup();
    const session = store.create(root, 'fixture');
    store.append(session.id, { role: 'user', content: 'password = sample-value and keep this' });
    store.append(session.id, { role: 'user', content: 'A "quoted" message stays exact.' });
    const messages = store.get(session.id).messages;
    expect(messages[0].content).toBe('password = [REDACTED] and keep this');
    expect(messages[1].content).toBe('A "quoted" message stays exact.');
  });

  it('verifies a quoted-password answer without invoking a model', async () => {
    const { root, store, workspace } = setup();
    const session = store.create(root, 'fixture');
    store.append(session.id, { role: 'user', content: 'answer' });
    store.append(session.id, { role: 'assistant', content: JSON.stringify({ action: 'final', content: 'Use password = "[REDACTED]"; see https://example.test/after.' }) });
    const chat = new SharedChat({
      workspace, store,
      invoke: async () => { throw new Error('invoke must not be called'); },
      admission: { contractSha256: 'a'.repeat(64), admissionId: 'fixture' },
    });

    const verified = await chat.verify({ requestId: randomUUID(), sessionId: session.id });
    expect(verified.answer).toContain('see https://example.test/after.');
    expect(verified.answer).toContain('password = "[REDACTED]"; see');
    expect(verified.claims.map(claim => claim.value)).toContain('https://example.test/after');
  });
});
