import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_MODELS, ModelRouter } from '../src/code/model-factory.js';
import type { Runner } from '../src/code/providers.js';
import { SessionStore } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';
import { SharedChat } from '../src/prime/chat.js';

const answer = (action: object) => JSON.stringify({
  is_error: false, result: JSON.stringify(action), modelUsage: { 'claude-model': { outputTokens: 1 } },
});
const failure = (result: string) => JSON.stringify({ is_error: true, result });
const list = answer({ action: 'list', path: '.' });
const final = answer({ action: 'final', content: 'done' });
const signedOut = failure('Failed to authenticate: OAuth session expired');

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

/** A chat whose claude CLI prints the given outputs, one per model call. */
function chatWith(outputs: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'echo-midturn-'));
  roots.push(root);
  let calls = 0;
  const runner: Runner = async (_command, args) => {
    const probe = ['auth', 'login', '--version', 'models'].includes(args[0]);
    return { code: 0, stdout: probe ? '' : outputs[calls++], stderr: '', timedOut: false };
  };
  const store = new SessionStore(join(root, 'state'));
  const workspace = new Workspace(root, [store.directory]);
  const router = new ModelRouter({ ...DEFAULT_MODELS, endpoint: 'http://127.0.0.1:9' }, { runner });
  const chat = new SharedChat({ workspace, store, models: router });
  const submit = () => chat.submit({ requestId: randomUUID(), prompt: 'hello', provider: 'claude' });
  return { router, submit, calls: () => calls };
}

describe('a sign-in that expires in the middle of a chat turn', () => {
  it('makes the provider unavailable until a later call succeeds', async () => {
    const { router, submit, calls } = chatWith([list, signedOut, final]);
    expect((await router.available('claude')).available).toBe(true);
    expect((await submit()).status).toBe('failed');
    expect(calls()).toBe(2);
    const after = await router.available('claude');
    expect(after.available).toBe(false);
    expect(after.reason).toContain('OAuth session expired');
    expect((await submit()).status).toBe('completed');
    expect(await router.available('claude')).toEqual({ available: true });
  });

  it('still makes the provider unavailable when the first step fails', async () => {
    const { router, submit } = chatWith([signedOut]);
    expect((await submit()).status).toBe('failed');
    expect((await router.available('claude')).available).toBe(false);
  });

  it('leaves the provider available when every step succeeds', async () => {
    const { router, submit, calls } = chatWith([list, list, final]);
    expect((await submit()).status).toBe('completed');
    expect(calls()).toBe(3);
    expect(await router.available('claude')).toEqual({ available: true });
  });

  it('handles a later failure that is not about sign-in as before', async () => {
    const { router, submit } = chatWith([list, failure('Overloaded')]);
    expect((await submit()).status).toBe('failed');
    const claude = (await router.report()).providers.find(p => p.id === 'claude');
    expect(claude).toMatchObject({ available: true, lastFailure: null });
  });
});
