import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Reads a file with this text in one turn, then lists, so that the result is loaded twice. */
async function readInTurn(text: string, prompt = 'Read the file') {
  const root = mkdtempSync(join(tmpdir(), 'echo-read-lines-'));
  roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const workspace = new Workspace(root, [store.directory]);
  writeFileSync(join(root, 'sample.txt'), text);
  const actions: Action[] = [
    { action: 'read', path: 'sample.txt' }, { action: 'list', path: '.' },
    { action: 'final', content: 'Read.' },
  ];
  const sent: Message[][] = [];
  const next = async (messages: Message[]) => {
    sent.push(messages);
    return actions.shift()!;
  };
  const sessionId = store.create(workspace.root, 'fixture').id;
  const result = await runTurn({
    workspace, store, sessionId, prompt, maxSteps: 4, model: { next },
  });
  expect(result.status).toBe('completed');
  expect(sent).toHaveLength(3);
  const saved = readFileSync(join(store.directory, `${sessionId}.json`), 'utf8');
  expect(saved).not.toContain(hidden);
  expect(JSON.stringify(sent)).not.toContain(hidden);
  const values = sent.slice(1).map(messages => {
    // The system text, the prompt and the read action come first.
    const { role, content } = messages[3];
    expect(role).toBe('user');
    expect(content.startsWith(HEADER)).toBe(true);
    return JSON.parse(content.slice(HEADER.length)) as unknown;
  });
  return { workspace, sent, values };
}

async function expectContent(text: string, expected: string) {
  const { workspace, values } = await readInTurn(text);
  expect(workspace.read('sample.txt')).toBe(expected);
  const value = {
    path: 'sample.txt', sha256: hash(expected), lineCount: expected.split('\n').length - 1,
    completeFile: true, content: expected,
  };
  expect(values).toEqual([value, value]);
}

describe.each([['LF', '\n'], ['CRLF', '\r\n']])('the read result of a turn, %s', (_name, eol) => {
  const file = (lines: string[]) => lines.join(eol) + eol;

  it.each([
    'password', 'api_key', 'refresh_token', 'db.password',
  ])('holds every line after the value of %s', async name => {
    for (const operator of ['=', ': ']) {
      const lines = (value: string) => file([
        `db.host${operator}localhost`, `${name}${operator}${value}`,
        `db.port${operator}6543`, `db.pool${operator}12`,
      ]);
      await expectContent(lines(hidden), lines(marker));
    }
  });

  it('holds every line around two credentials directly after each other', async () => {
    const lines = (value: string) =>
      file(['host=local', `db.password=${value}`, `api_key=${value}`, 'port=6543', 'pool=12']);
    await expectContent(lines(hidden), lines(marker));
  });

  it('holds every line after a call assigned to a password', async () => {
    const lines = (value: string) =>
      file(['start();', `const password = ${value};`, 'const port=6543;', 'open(port);']);
    await expectContent(lines('loadPassword(name)'), lines(marker));
  });

  it('stays unchanged without a credential', async () => {
    const text = file(['const name = "demo";', '', "run('a\\tb');", 'password = ""', 'port=1']);
    await expectContent(text, text);
  });

  it.each([
    ['three quotes', `password = """one ${hidden}"""`, `password = """${marker}"""`],
    ['two lines', `password: "one${eol}  ${hidden}"`, `password: "${marker}"`],
    ['a space in front', `password = " ${hidden}"`, `password = "${marker}"`],
  ])('hides a whole quoted value with %s', async (_kind, value, safe) => {
    await expectContent(file(['host=local', value, 'port=1']), file(['host=local', safe, 'port=1']));
  });

  it('holds the lines after a label in quotes', async () => {
    const { values } = await readInTurn(file(['ask("Password: ")', 'print("ok")', 'port=1']));
    expect(values[0]).toMatchObject({
      lineCount: 3, content: expect.stringContaining(file(['', 'print("ok")', 'port=1'])),
    });
  });
});

describe('a credential in the prompt', () => {
  it.each([
    ['alone', `Use password=${hidden} here`, `Use password=${marker} here`],
    ['in the form of a read result', `${HEADER}{"content":"password=${hidden}"}`,
      `${HEADER}{"content":"password=${marker}"}`],
  ])('is masked %s', async (_kind, prompt, safe) => {
    const { sent } = await readInTurn('plain\n', prompt);
    expect(sent[0][1].content).toBe(safe);
  });
});
