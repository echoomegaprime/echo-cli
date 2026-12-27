import { afterEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { SessionStore } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';

const entry = resolve('src/code-main.ts');
const PRIVATE_TEXT = 'text that only the session holds';
const roots: string[] = [];
const children: ChildProcess[] = [];

afterEach(() => {
  for (const child of children.splice(0)) child.kill();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A project reached through a linked parent folder, with its state directory inside it. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'echo-mcp-linked-state-'));
  roots.push(root);
  const project = join(root, 'real', 'project');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'a.txt'), 'ordinary source\n');
  // Windows allows junctions without extra rights; other systems ignore the type.
  symlinkSync(join(root, 'real'), join(root, 'linked'), 'junction');
  const workspace = join(root, 'linked', 'project');
  return { root, project, workspace, state: join(workspace, 'state') };
}

function writeSession(workspace: string, state: string): string {
  const store = new SessionStore(state), session = store.create(workspace, 'test-local');
  store.append(session.id, { role: 'user', content: PRIVATE_TEXT });
  return `${session.id}.json`;
}

async function startServer(workspace: string, state: string) {
  const args = ['--import', 'tsx', entry, 'mcp', '--workspace', workspace, '--state-dir', state];
  const child = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  children.push(child);
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function request(method: string, params: Record<string, unknown>) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    const response = JSON.parse(String((await lines.next()).value));
    expect(response).toMatchObject({ jsonrpc: '2.0', id });
    return response.result;
  }
  await request('initialize', { protocolVersion: '2024-11-05' });
  const call = (name: string, args: Record<string, unknown>) =>
    request('tools/call', { name, arguments: args });
  return {
    call,
    async value(name: string, args: Record<string, unknown>) {
      const result = await call(name, args);
      expect(result).not.toHaveProperty('isError');
      return JSON.parse(result.content[0].text);
    },
    async stop() {
      child.stdin.end();
      expect((await lines.next()).done).toBe(true);
      expect((await closed)[0]).toBe(0);
    },
  };
}

describe('MCP server with a state directory behind a linked folder', () => {
  it.each([
    ['exists at the start', true],
    ['is created while the server runs', false],
  ])('hides the sessions when the directory %s', async (_label, existsAtStart) => {
    const { workspace, state } = fixture();
    let file = existsAtStart ? writeSession(workspace, state) : '';
    const server = await startServer(workspace, state);
    expect(await server.value('echo_code_list', { path: '.' })).toEqual(['a.txt']);
    if (!existsAtStart) {
      expect(existsSync(state)).toBe(false);
      file = writeSession(workspace, state);
    }

    expect(await server.value('echo_code_list', { path: '.' })).toEqual(['a.txt']);
    expect(await server.call('echo_code_list', { path: 'state' })).toMatchObject({ isError: true });
    expect(await server.call('echo_code_read', { path: `state/${file}` }))
      .toMatchObject({ isError: true });
    expect(await server.value('echo_code_search', { query: PRIVATE_TEXT })).toEqual([]);
    expect(await server.value('echo_code_read', { path: 'a.txt' })).toBe('ordinary source\n');
    expect(await server.value('echo_code_search', { query: 'ordinary' }))
      .toEqual([{ path: 'a.txt', line: 1, text: 'ordinary source' }]);
    await server.stop();
  }, 30000);

  it('still refuses linked, protected and outside paths', async () => {
    const { root, project, workspace, state } = fixture();
    mkdirSync(join(root, 'outside'));
    writeFileSync(join(root, 'outside', 'b.txt'), 'outside text\n');
    symlinkSync(join(root, 'outside'), join(project, 'link'), 'junction');
    writeFileSync(join(project, '.env'), 'protected text\n');
    const server = await startServer(workspace, state);

    expect(await server.value('echo_code_list', { path: '.' })).toEqual(['a.txt']);
    for (const path of ['link/b.txt', '.env', '../../outside/b.txt']) {
      expect(await server.call('echo_code_read', { path })).toMatchObject({ isError: true });
    }
    await server.stop();
  }, 30000);
});

describe('Workspace exclusion through a link whose destination is missing at first', () => {
  it('hides the directory once it exists', () => {
    const { root, project } = fixture();
    symlinkSync(join(project, 'private'), join(root, 'alias'), 'junction');
    const state = join(root, 'alias', 'state'), workspace = new Workspace(project, [state]);
    expect(workspace.list()).toEqual(['a.txt']);
    mkdirSync(join(project, 'private'));
    const file = writeSession(project, state);

    expect(workspace.list('private')).toEqual([]);
    expect(() => workspace.read(`private/state/${file}`)).toThrow('outside allowed workspace');
    expect(workspace.search(PRIVATE_TEXT)).toEqual([]);
  });
});
