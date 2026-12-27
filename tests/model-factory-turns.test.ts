import { describe, expect, it } from 'vitest';
import { DEFAULT_MODELS, ModelRouter } from '../src/code/model-factory.js';
import type { Runner, RunResult } from '../src/code/providers.js';

const messages = [{ role: 'user' as const, content: 'hello' }];
const final = (content: string) => JSON.stringify({ action: 'final', content });
const claude = (content: string, model: string) => JSON.stringify({ is_error: false, result: final(content), modelUsage: { [model]: { outputTokens: 1 } } });
const failedClaude = JSON.stringify({ is_error: true, result: 'Failed to authenticate: OAuth session expired' });
const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: '', timedOut: false });

function deferredRunner(results: RunResult[]) {
  const waits: { resolve: (result: RunResult) => void }[] = [];
  let calls = 0;
  const run: Runner = async (_command, args) => {
    if (args[0] === 'auth' || args[0] === 'login' || args[0] === '--version' || args[0] === 'models') return ok('');
    const result = results[calls++];
    return new Promise<RunResult>(resolve => waits.push({ resolve: () => resolve(result) }));
  };
  return { run, release: (index: number) => waits[index].resolve(results[index]) };
}

describe('overlapping model turns', () => {
  it('keeps a failed turn unanswered and preserves its sign-in failure', async () => {
    const runner = deferredRunner([ok(failedClaude), ok(claude('success', 'claude-sonnet'))]);
    const router = new ModelRouter(DEFAULT_MODELS, { runner: runner.run });
    const failed = router.turn('claude');
    const succeeded = router.turn('claude');
    const failedCall = failed.model.next(messages);
    const successCall = succeeded.model.next(messages);
    runner.release(0);
    await expect(failedCall).rejects.toThrow(/OAuth session expired/);
    expect(failed.answered()).toBeNull();
    expect((await router.available('claude')).available).toBe(false);
    runner.release(1);
    await successCall;
    expect(succeeded.answered()).toMatchObject({ answered: true, model: 'claude-sonnet' });
  });

  it('retains each successful turn answer and model independently', async () => {
    const runner = deferredRunner([ok(claude('first', 'claude-one')), ok(claude('second', 'claude-two'))]);
    const router = new ModelRouter(DEFAULT_MODELS, { runner: runner.run });
    const first = router.turn('claude');
    const second = router.turn('claude');
    const firstCall = first.model.next(messages);
    const secondCall = second.model.next(messages);
    runner.release(0);
    await firstCall;
    expect(first.answered()).toMatchObject({ model: 'claude-one', answered: true });
    runner.release(1);
    await secondCall;
    expect(second.answered()).toMatchObject({ model: 'claude-two', answered: true });
    expect(first.info()).toMatchObject({ model: 'claude-one', answered: true });
  });

  it('reports different providers from their own overlapping calls', async () => {
    const gpt = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: final('gpt') } });
    const runner = deferredRunner([ok(claude('claude', 'claude-model')), ok(gpt)]);
    const router = new ModelRouter(DEFAULT_MODELS, { runner: runner.run });
    const claudeTurn = router.turn('claude');
    const gptTurn = router.turn('gpt');
    const claudeCall = claudeTurn.model.next(messages);
    const gptCall = gptTurn.model.next(messages);
    runner.release(0);
    await claudeCall;
    runner.release(1);
    await gptCall;
    expect(claudeTurn.answered()).toMatchObject({ id: 'claude', model: 'claude-model' });
    expect(gptTurn.answered()).toMatchObject({ id: 'gpt', model: null, reported: false });
  });
});
