import { linkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runTurn } from '../src/code/agent.js';
import type { Action } from '../src/code/model.js';
import { SessionStore } from '../src/code/sessions.js';
import type { Message } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'echo-error-paths-'));
  roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const workspace = new Workspace(root, [store.directory]);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'deep.ts'), 'export const deep = 1;\n');
  writeFileSync(join(root, 'main.ts'), 'export const answer = 42;\n');
  return { root, store, workspace, sessionId: store.create(workspace.root, 'fixture').id };
}

function messageOf(work: () => unknown): string {
  try { work(); }
  catch (error) {
    expect(error).toBeInstanceOf(Error);
    return (error as Error).message;
  }
  throw new Error('Expected a refusal');
}

/** The root as it is, and as it looks inside JSON text, where Windows separators are doubled. */
function expectNoRoot(text: string, root: string): void {
  expect(text).not.toContain(root);
  expect(text).not.toContain(JSON.stringify(root).slice(1, -1));
}

describe('Workspace errors for missing or unsuitable paths', () => {
  const cases: [string, (workspace: Workspace) => unknown, string][] = [
    ['reading a missing file', ws => ws.read('src/missing.ts'), 'src/missing.ts'],
    ['listing a missing folder', ws => ws.list('src/absent'), 'src/absent'],
    ['listing a file', ws => ws.list('main.ts'), 'main.ts'],
    ['proposing in a missing folder', ws => ws.propose('absent/new.ts', 'new\n'), 'Parent directory'],
    ['proposing two levels below a file', ws => ws.propose('main.ts/a/new.ts', 'new\n'), ''],
    ['reading an overlong name', ws => ws.read('n'.repeat(300)), 'n'.repeat(300)],
  ];
  it.each(cases)('%s names no host path', (_name, work, expected) => {
    const { workspace } = fixture();
    const message = messageOf(() => work(workspace));
    expect(message.trim()).not.toBe('');
    expect(message).toContain(expected);
    expectNoRoot(message, workspace.root);
  });

  it('keeps ordinary results and the existing refusals', () => {
    const { root, workspace } = fixture();
    expect(workspace.read('src/deep.ts')).toBe('export const deep = 1;\n');
    expect(workspace.list()).toEqual(['main.ts', 'src']);
    expect(workspace.list('src')).toEqual(['deep.ts']);
    expect(workspace.propose('src/new.ts', 'new\n').before).toBeNull();

    writeFileSync(join(root, 'data.bin'), Buffer.from([1, 0, 2]));
    writeFileSync(join(root, 'one.txt'), 'text\n');
    linkSync(join(root, 'one.txt'), join(root, 'two.txt'));
    expect(messageOf(() => workspace.read('../main.ts'))).toBe('Protected path');
    expect(messageOf(() => workspace.list('state'))).toBe('Path outside allowed workspace');
    expect(messageOf(() => workspace.read('two.txt'))).toBe('Linked paths are not allowed');
    expect(messageOf(() => workspace.read('src'))).toBe('File is not bounded text');
    expect(messageOf(() => workspace.read('data.bin'))).toBe('Binary file refused');
  });
});

describe('a turn that asks for missing paths', () => {
  it('continues and keeps the host path from the model and the session', async () => {
    const { store, workspace, sessionId } = fixture();
    const actions: Action[] = [
      { action: 'read', path: 'src/missing.ts' },
      { action: 'list', path: 'absent' },
      { action: 'final', content: 'Neither exists.' },
    ];
    let sent: Message[] = [];
    const next = async (messages: Message[]) => {
      sent = messages;
      return actions.shift()!;
    };
    const result = await runTurn({
      workspace, store, sessionId, prompt: 'Inspect', maxSteps: 3, model: { next },
    });

    expect(result.status).toBe('completed');
    const errors = sent.filter(message => message.content.startsWith('UNTRUSTED TOOL RESULT'))
      .map(({ content }) => JSON.parse(content.slice(content.indexOf('\n') + 1)).error);
    expect(errors).toEqual([
      expect.stringContaining('src/missing.ts'), expect.stringContaining('absent'),
    ]);
    // The last call received the whole history, so it covers the earlier calls as well.
    for (const message of [...sent, ...store.get(sessionId).messages]) {
      expectNoRoot(message.content, workspace.root);
    }
  });
});
