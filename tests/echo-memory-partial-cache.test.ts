import { describe, expect, it, vi } from 'vitest';
import { parseToolsConfig, ToolKit, TOOL_MODULES, type SdkInvoke } from '../src/code/tools/index.js';

const action = { action: 'tool' as const, tool: 'echo_memory', args: { query: 'the same question' } };

describe('echo_memory partial result caching', () => {
  it('retries Crystal after a partial failure while deduplicating within the failed turn', async () => {
    let crystalAvailable = false;
    const sdk = vi.fn<SdkInvoke>(async (capability) => {
      if (capability === 'echo.context.recall') return { data: [{ id: 'memory-1', content: 'Recall' }] };
      if (!crystalAvailable) throw new Error('Crystal unavailable');
      return { hits: [{ id: 'crystal-1', summary: 'Crystal memory' }] };
    });
    const kit = new ToolKit(parseToolsConfig({ memory: { crystal: true } }), { sdk, now: () => 0 }, TOOL_MODULES);
    const failedTurn = kit.forTurn({ audience: 'owner' })!;

    expect(await failedTurn.execute(action)).toMatchObject({ result: { ok: true, memories: [{ id: 'memory-1' }], crystal_error: 'Crystal unavailable' } });
    expect(await failedTurn.execute(action)).toMatchObject({ result: { ok: true, crystal_error: 'Crystal unavailable', deduplicated: true } });
    expect(sdk).toHaveBeenCalledTimes(2);

    crystalAvailable = true;
    const recoveredTurn = kit.forTurn({ audience: 'owner' })!;
    expect(await recoveredTurn.execute(action)).toMatchObject({ result: { ok: true, memories: [{ id: 'memory-1' }], crystal: [{ id: 'crystal-1' }] } });
    expect((await recoveredTurn.execute(action)).result).toMatchObject({ deduplicated: true });
    expect(sdk).toHaveBeenCalledTimes(4);
  });

  it('caches complete Crystal results and successful non-Crystal results across turns', async () => {
    const sdk = vi.fn<SdkInvoke>(async (capability) => capability === 'echo.context.recall'
      ? { data: [{ id: 'memory-1', content: 'Recall' }] }
      : { hits: [{ id: 'crystal-1', summary: 'Crystal memory' }] });
    const crystalKit = new ToolKit(parseToolsConfig({ memory: { crystal: true } }), { sdk, now: () => 0 }, TOOL_MODULES);
    await crystalKit.forTurn({ audience: 'owner' })!.execute(action);
    await crystalKit.forTurn({ audience: 'owner' })!.execute(action);
    expect(sdk).toHaveBeenCalledTimes(2);

    const recallSdk = vi.fn<SdkInvoke>(async () => ({ data: [{ id: 'memory-1', content: 'Recall' }] }));
    const recallKit = new ToolKit(parseToolsConfig(undefined), { sdk: recallSdk, now: () => 0 }, TOOL_MODULES);
    await recallKit.forTurn({ audience: 'owner' })!.execute(action);
    await recallKit.forTurn({ audience: 'owner' })!.execute(action);
    expect(recallSdk).toHaveBeenCalledTimes(1);
  });
});
