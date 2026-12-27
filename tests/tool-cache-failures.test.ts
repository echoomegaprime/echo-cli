import { describe, expect, it, vi } from 'vitest';
import { parseToolsConfig, ToolKit, TOOL_MODULES, type SdkInvoke } from '../src/code/tools/index.js';

describe('tool result caching', () => {
  it('retries a failed Wolfram result on a later turn and caches the recovery', async () => {
    let configured = false;
    const sdk = vi.fn<SdkInvoke>(async () => configured ? { ok: true, result: '42' } : { ok: false, appid_present: false });
    const kit = new ToolKit(parseToolsConfig(undefined), { sdk, now: () => 0 }, TOOL_MODULES);
    const action = { action: 'tool' as const, tool: 'wolfram', args: { query: 'two plus two' } };

    const firstTurn = kit.forTurn({ audience: 'owner' });
    expect(firstTurn).toBeDefined();
    expect((await firstTurn!.execute(action)).result).toMatchObject({ ok: false });
    configured = true;
    const secondTurn = kit.forTurn({ audience: 'owner' });
    expect((await secondTurn!.execute(action)).result).toMatchObject({ ok: true, result: '42' });
    expect(sdk).toHaveBeenCalledTimes(2);
    const thirdTurn = kit.forTurn({ audience: 'owner' });
    await thirdTurn!.execute(action);
    expect(thirdTurn!.events[1]).toMatchObject({ type: 'tool_result', cache_hit: true });
    expect(sdk).toHaveBeenCalledTimes(2);
  });

  it('retries a missing knowledge document on a later turn', async () => {
    let present = false;
    const sdk = vi.fn<SdkInvoke>(async () => present ? { data: { doc_id: 'doc-1', title: 'Found', body_md: 'Body' } } : {});
    const kit = new ToolKit(parseToolsConfig(undefined), { sdk, now: () => 0 }, TOOL_MODULES);
    const action = { action: 'tool' as const, tool: 'echo_knowledge', args: { doc_id: 'doc-1' } };

    const firstTurn = kit.forTurn({ audience: 'owner' });
    expect((await firstTurn!.execute(action)).result).toMatchObject({ ok: false });
    present = true;
    const secondTurn = kit.forTurn({ audience: 'owner' });
    expect((await secondTurn!.execute(action)).result).toMatchObject({ ok: true, title: 'Found', body: 'Body' });
    expect(sdk).toHaveBeenCalledTimes(2);
  });

  it('deduplicates a failed call within the same turn without caching it across turns', async () => {
    const sdk = vi.fn<SdkInvoke>(async () => ({ ok: false, appid_present: false }));
    const kit = new ToolKit(parseToolsConfig(undefined), { sdk, now: () => 0 }, TOOL_MODULES);
    const action = { action: 'tool' as const, tool: 'wolfram', args: { query: 'same query' } };
    const turn = kit.forTurn({ audience: 'owner' });

    expect((await turn!.execute(action)).result).toMatchObject({ ok: false });
    expect((await turn!.execute(action)).result).toMatchObject({ ok: false, deduplicated: true });
    expect(sdk).toHaveBeenCalledTimes(1);
    const laterTurn = kit.forTurn({ audience: 'owner' });
    await laterTurn!.execute(action);
    expect(sdk).toHaveBeenCalledTimes(2);
    expect(laterTurn!.events[1]).toMatchObject({ type: 'tool_result', cache_hit: false });
  });
});
