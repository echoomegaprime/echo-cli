import { describe, expect, it, vi } from 'vitest';
import {
  parseToolsConfig, ToolKit, TOOL_MODULES, type SdkInvoke,
} from '../src/code/tools/index.js';

const upper = 'Deed-A', lower = 'deed-a';
const both = { [upper]: 'Text of the upper deed', [lower]: 'Text of the lower deed' };
const call = (args: Record<string, unknown>) =>
  ({ action: 'tool' as const, tool: 'echo_knowledge', args });

function fixture(documents: Record<string, string> = both) {
  const sdk = vi.fn<SdkInvoke>(async (capability, _command, options) => {
    if (capability === 'echo.knowledge.search') return { hits: [{ doc_id: upper, title: 'Deed' }] };
    const id = options.doc_id as string;
    return id in documents ? { data: { doc_id: id, title: id, body_md: documents[id] } } : {};
  });
  const kit = new ToolKit(parseToolsConfig(undefined), { sdk, now: () => 1000 }, TOOL_MODULES);
  const sent = () => sdk.mock.calls.map(([capability, , options]) =>
    [capability, options.doc_id ?? options.query]);
  return { sent, turn: () => kit.forTurn({ audience: 'owner' })! };
}

describe('echo_knowledge doc_id letter case', () => {
  it('reads each id in one turn and deduplicates only the exact repeat', async () => {
    const { sent, turn } = fixture(), tools = turn();
    const first = await tools.execute(call({ doc_id: upper }));
    const second = await tools.execute(call({ doc_id: lower }));
    const repeat = await tools.execute(call({ doc_id: upper }));

    expect(sent()).toEqual([['echo.knowledge.get', upper], ['echo.knowledge.get', lower]]);
    expect(first.result).toMatchObject({ ok: true, doc_id: upper, body: both[upper] });
    expect(second.result).toMatchObject({ ok: true, doc_id: lower, body: both[lower] });
    expect(second.result).not.toHaveProperty('deduplicated');
    expect(repeat.result).toMatchObject({ body: both[upper], deduplicated: true });
  });

  it('keeps the ids apart across turns and serves an exact repeat from the cache', async () => {
    const { sent, turn } = fixture();
    await turn().execute(call({ doc_id: upper }));
    const second = await turn().execute(call({ doc_id: lower }));
    const later = turn(), cached = await later.execute(call({ doc_id: upper }));

    expect(sent()).toEqual([['echo.knowledge.get', upper], ['echo.knowledge.get', lower]]);
    expect(second.result).toMatchObject({ ok: true, doc_id: lower, body: both[lower] });
    expect(cached.result).toMatchObject({ ok: true, doc_id: upper, body: both[upper] });
    expect(later.events[1]).toMatchObject({ type: 'tool_result', cache_hit: true });
  });

  it('looks again when a missing id is retried in another letter case', async () => {
    const { sent, turn } = fixture({ [upper]: both[upper] }), tools = turn();
    const missing = await tools.execute(call({ doc_id: lower }));
    const found = await tools.execute(call({ doc_id: upper }));

    expect(sent()).toEqual([['echo.knowledge.get', lower], ['echo.knowledge.get', upper]]);
    expect(missing.result).toMatchObject({ ok: false, doc_id: lower });
    expect(found.result).toMatchObject({ ok: true, doc_id: upper, body: both[upper] });
  });

  it('still shares searches across letter case and repeated spaces', async () => {
    const { sent, turn } = fixture(), tools = turn();
    await tools.execute(call({ query: 'Harbour   Deed' }));
    const repeat = await tools.execute(call({ query: 'harbour deed' }));
    const later = turn();
    await later.execute(call({ query: 'HARBOUR DEED' }));

    expect(sent()).toEqual([['echo.knowledge.search', 'Harbour   Deed']]);
    expect(repeat.result).toMatchObject({ ok: true, deduplicated: true });
    expect(later.events[1]).toMatchObject({ type: 'tool_result', cache_hit: true });
  });
});
