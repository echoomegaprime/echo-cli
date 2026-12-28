import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SessionStore } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';
import { SharedChat } from '../src/prime/chat.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function fixture(prompt: string, tools: { action: string; detail: string }[], answer: string) {
  const root = mkdtempSync(join(tmpdir(), 'verify-claim-source-')); roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const workspace = new Workspace(root, [store.directory]);
  const session = store.create(root, 'qwen2.5-coder:7b');
  store.append(session.id, { role: 'user', content: prompt });
  for (const tool of tools) store.append(session.id, { role: 'user', content: `UNTRUSTED TOOL RESULT (${tool.action}):\n${tool.detail}` });
  store.append(session.id, { role: 'assistant', content: JSON.stringify({ action: 'final', content: answer }) });
  const invoke = vi.fn(async () => { throw new Error('invoke must not be called'); });
  const chat = new SharedChat({ workspace, store, invoke, admission: { contractSha256: 'fixture-sha', admissionId: 'fixture-admission' } });
  return { chat, session, invoke };
}

describe('verify claim sources', () => {
  it('uses the first supporting tool result with whole-number and whole-path matching', async () => {
    const { chat, session } = fixture(
      'The owner message says 42 units.',
      [
        { action: 'first', detail: 'The reading was 142 ms and the file is lib/app-config.ts.' },
        { action: 'second', detail: 'The reading was 43 ms and the file is src/config.ts.' },
      ],
      'The value is 42 units and the file is src/config.ts.',
    );
    const reply = await chat.verify({ requestId: randomUUID(), sessionId: session.id });
    expect(reply.claims.map(claim => [claim.value, claim.verified, claim.source])).toEqual([
      ['42 units', true, "the user's message"],
      ['src/config.ts', true, 'tool result 2 (second)'],
    ]);
  });

  it('does not credit a whole number found inside a larger number', async () => {
    const { chat, session } = fixture(
      'Report the timing.',
      [{ action: 'first', detail: 'The timing was 142 ms.' }, { action: 'second', detail: 'The timing was 42 ms.' }],
      'The timing was 42 ms.',
    );
    const reply = await chat.verify({ requestId: randomUUID(), sessionId: session.id });
    expect(reply.claims).toEqual([expect.objectContaining({ value: '42 ms', verified: true, source: 'tool result 2 (second)' })]);
  });

  it('credits a quantity to a tool result when only its number appears there', async () => {
    const { chat, session } = fixture('Read the calibration.', [{ action: 'read', detail: 'calibration=714' }], 'Calibration is 714 units.');
    const reply = await chat.verify({ requestId: randomUUID(), sessionId: session.id });
    expect(reply.claims).toEqual([expect.objectContaining({ value: '714 units', verified: true, source: 'tool result 1 (read)' })]);
  });

  it('leaves unsupported claims unverified with a null source and unchanged counts', async () => {
    const { chat, session } = fixture('No evidence for this value.', [{ action: 'read', detail: 'calibration=714' }], 'Calibration is 715 units.');
    const reply = await chat.verify({ requestId: randomUUID(), sessionId: session.id });
    expect(reply.claims).toEqual([expect.objectContaining({ value: '715 units', verified: false, source: null })]);
    expect(reply.summary).toEqual({ total: 1, verified: 0, unverified: 1 });
  });
});
