import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalModel } from '../src/code/model.js';
import { CliModel, type Runner, type RunResult } from '../src/code/providers.js';
import { runTurn } from '../src/code/agent.js';
import { SessionStore } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];
const reply = (content: string) => new Response(JSON.stringify({ done: true, message: { content } }));
const providerResult = (text: string): RunResult => ({ code: 0, stdout: JSON.stringify({ is_error: false, result: text, modelUsage: {} }), stderr: '', timedOut: false });

afterEach(() => {
  vi.unstubAllGlobals();
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }));
});

function fixture(model: string) {
  const root = mkdtempSync(join(tmpdir(), 'echo-proposal-redaction-'));
  roots.push(root);
  const project = join(root, 'project');
  const sessions = join(root, 'sessions');
  mkdirSync(project);
  const workspace = new Workspace(project);
  const store = new SessionStore(sessions);
  return { project, workspace, store, session: store.create(project, model) };
}

async function run(model: LocalModel | CliModel, project: string, workspace: Workspace, store: SessionStore, sessionId: string) {
  return runTurn({ workspace, store, sessionId, model, mode: 'propose', prompt: 'Create the file', maxSteps: 3 });
}

function actions(content: string) {
  return [
    JSON.stringify({ action: 'propose', path: 'generated.ts', content }),
    JSON.stringify({ action: 'final', content: 'finished' }),
  ];
}

describe('proposal redaction boundary', () => {
  it.each(['local', 'claude'])('refuses redaction-sensitive proposals from %s without persisting the value', async provider => {
    const hidden = 'sample-' + 'x'.repeat(8) + ' value';
    const content = `export const password = "${hidden}";\n`;
    const f = fixture(provider);
    let next = actions(content);
    const model = provider === 'local'
      ? new LocalModel('http://127.0.0.1:11434', 'local')
      : new CliModel('claude', { runner: (async () => providerResult(next.shift()!)) as Runner });
    if (provider === 'local') vi.stubGlobal('fetch', vi.fn(async () => reply(next.shift()!)));

    const result = await run(model, f.project, f.workspace, f.store, f.session.id);
    const saved = f.store.get(f.session.id);
    expect(result.status).not.toBe('pending_approval');
    expect(result.pending).toBe(0);
    expect(saved.proposals).toHaveLength(0);
    expect(existsSync(join(f.project, 'generated.ts'))).toBe(false);
    for (const word of hidden.split(' ')) expect(JSON.stringify(saved)).not.toContain(word);
  });

  it.each(['local', 'claude'])('stages ordinary proposals from %s unchanged', async provider => {
    const content = 'export const answer = 42;\n';
    const f = fixture(provider);
    let next = actions(content);
    const model = provider === 'local'
      ? new LocalModel('http://127.0.0.1:11434', 'local')
      : new CliModel('claude', { runner: (async () => providerResult(next.shift()!)) as Runner });
    if (provider === 'local') vi.stubGlobal('fetch', vi.fn(async () => reply(next.shift()!)));

    const result = await run(model, f.project, f.workspace, f.store, f.session.id);
    const saved = f.store.get(f.session.id);
    expect(result.status).toBe('pending_approval');
    expect(result.pending).toBe(1);
    expect(saved.proposals[0]?.after).toBe(content);
  });
});
