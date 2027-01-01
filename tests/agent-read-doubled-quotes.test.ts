import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runTurn } from '../src/code/agent.js';
import type { Action } from '../src/code/model.js';
import { SessionStore } from '../src/code/sessions.js';
import type { Message } from '../src/code/sessions.js';
import { Workspace, hash } from '../src/code/workspace.js';

const HEADER = 'UNTRUSTED TOOL RESULT (read):\n';
const hidden = 'q'.repeat(12);
const marker = '[REDACTED]';
const rest = '\nport=5432\nhost=db\n';
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Reads a file whose first line is given, and checks the result in the message and the session. */
async function expectFirstLine(line: string, safe: string) {
  const root = mkdtempSync(join(tmpdir(), 'echo-read-doubled-'));
  roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const workspace = new Workspace(root, [store.directory]);
  writeFileSync(join(root, 'settings.txt'), line + rest);
  const actions: Action[] = [
    { action: 'read', path: 'settings.txt' }, { action: 'final', content: 'done' },
  ];
  const sent: Message[][] = [];
  const next = async (messages: Message[]) => {
    sent.push(messages);
    return actions.shift()!;
  };
  const sessionId = store.create(workspace.root, 'fixture').id;
  const result = await runTurn({
    workspace, store, sessionId, prompt: 'Read the settings', model: { next },
  });
  expect(result.status).toBe('completed');
  const message = sent[1].at(-1)!, saved = store.get(sessionId).messages;
  expect(message.role).toBe('user');
  expect(message.content.startsWith(HEADER)).toBe(true);
  const content = safe + rest;
  expect(workspace.read('settings.txt')).toBe(content);
  expect(JSON.parse(message.content.slice(HEADER.length))).toEqual({
    path: 'settings.txt', sha256: hash(content), lineCount: 3, completeFile: true, content,
  });
  expect(saved).toContainEqual(message);
  return JSON.stringify([sent, saved]);
}

describe('the read result of a turn', () => {
  it.each([
    ['doubled double quotes', `conn = "password=""${hidden}"";mode=1"`,
      `conn = "password=""${marker}"";mode=1"`],
    ['doubled double quotes with a space', `conn = "password=""one ${hidden}"""`,
      `conn = "password=""${marker}"""`],
    ['doubled single quotes', `query = 'api_key = ''one ${hidden}'''`,
      `query = 'api_key = ''${marker}'''`],
    ['a backslash', `password=corp\\new-${hidden}`, `password=${marker}`],
    ['double quotes with spaces', `password="one ${hidden} two"`, `password="${marker}"`],
  ])('hides a value with %s and holds the lines after it', async (_kind, line, safe) => {
    expect(await expectFirstLine(line, safe)).not.toContain(hidden);
  });

  it.each([
    'login(password="", user="")', "login(password='', user='')", '<input password=""/>',
    'password = "" and user = ""',
  ])('keeps the empty value in %s', async line => {
    await expectFirstLine(line, line);
  });
});
