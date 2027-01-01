import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ModelRouter, parseModelsConfig } from '../src/code/model-factory.js';
import { SharedChat } from '../src/prime/chat.js';
import { Workspace } from '../src/code/workspace.js';
import { SessionStore } from '../src/code/sessions.js';
import type { Message } from '../src/code/sessions.js';
import type { Runner } from '../src/code/providers.js';
import type { PrimeAutonomyHooks } from '../src/prime/autonomy-hooks.js';

const PROMPT = 'Summarise the attached 40-page PDF contract and list the risks';
const CAP = "exceeds agy's command-line prompt cap";
const text = (length: number) => 'plain words '.repeat(Math.ceil(length / 12)).slice(0, length);
const final = (content: string) => JSON.stringify({ action: 'final', content });

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** A chat with stand-in CLIs, a stored history and, when given, prepared context of that length. */
function fixture(options: { model?: string; history?: number; context?: number }) {
  const root = mkdtempSync(join(tmpdir(), 'prime-argon-'));
  const state = mkdtempSync(join(tmpdir(), 'prime-argon-state-'));
  dirs.push(root, state);
  const calls: { cmd: string; args: string[] }[] = [];
  const runner: Runner = async (cmd, args) => {
    calls.push({ cmd, args });
    const stdout = cmd === 'claude'
      ? JSON.stringify({ is_error: false, result: final('claude answer') })
      : JSON.stringify({ status: 'SUCCESS', response: final('argon answer') });
    return { code: 0, stdout, stderr: '', timedOut: false };
  };
  const workspace = new Workspace(root, [state]), store = new SessionStore(state);
  const session = store.create(workspace.root, options.model ?? 'auto');
  for (let left = options.history ?? 0; left > 0; left -= 2000) {
    const role: Message['role'] = session.messages.length % 2 ? 'assistant' : 'user';
    session.messages.push({ role, content: text(Math.min(left, 2000)) });
  }
  store.save(session);
  const context = options.context;
  const autonomyHooks = context === undefined ? undefined : {
    before: async () => ({ context: text(context), activity: [] }),
    after: async () => [],
  } as unknown as PrimeAutonomyHooks;
  const models = new ModelRouter(parseModelsConfig({ auto: { classifier: 'rules' } }), { runner });
  const chat = new SharedChat({ workspace, store, models, autonomyHooks });
  return {
    submit: (provider: string) =>
      chat.submit({ requestId: randomUUID(), prompt: PROMPT, sessionId: session.id, provider }),
    /** Commands that carried a turn, without the status probes. */
    turns: () => calls.filter(c => !['--version', 'auth', 'models'].includes(c.args[0]))
      .map(c => c.cmd),
  };
}

describe('auto mode counts the prepared turn context against the Argon prompt cap', () => {
  it('goes to Claude when history and prepared context together are too large', async () => {
    const f = fixture({ history: 20000, context: 8000 });
    const reply = await f.submit('auto');
    expect(reply).toMatchObject({
      status: 'completed', answer: 'claude answer', model: { id: 'claude' },
    });
    expect(reply.model?.routed?.considered).toEqual([
      { id: 'argon', available: false, reason: expect.stringContaining(CAP) },
      { id: 'claude', available: true },
    ]);
    expect(f.turns()).toEqual(['claude']);
  });

  it.each([
    ['a new conversation with prepared context', { context: 8000 }],
    ['a stored history without autonomy hooks', { history: 12000 }],
  ])('still completes on Argon for %s', async (_name, options) => {
    const f = fixture(options);
    const reply = await f.submit('auto');
    expect(reply).toMatchObject({
      status: 'completed', answer: 'argon answer', model: { id: 'argon' },
    });
    expect(reply.model?.routed?.considered).toEqual([{ id: 'argon', available: true }]);
    expect(f.turns()).toEqual(['agy']);
  });

  it('fails without another provider when the user chose Argon directly', async () => {
    const f = fixture({ model: 'argon', history: 20000, context: 8000 });
    const reply = await f.submit('argon');
    expect(reply).toMatchObject({ status: 'failed', model: { id: 'argon', answered: false } });
    expect(reply.answer).toContain('the prompt is too large');
    expect(f.turns()).toEqual([]);
  });
});
