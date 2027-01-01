import { describe, expect, it, vi } from 'vitest';
import {
  parseToolsConfig, ToolKit, TOOL_MODULES, type SdkInvoke,
} from '../src/code/tools/index.js';

const good = 'two plus two', bad = 'no such thing';
const ask = (query: string) => ({ action: 'tool' as const, tool: 'wolfram', args: { query } });
const address = (query: string) =>
  'https://www.wolframalpha.com/input?i=' + encodeURIComponent(query);

function fixture() {
  const sdk = vi.fn<SdkInvoke>(async (_capability, _command, options) =>
    ({ result: options.query === good ? '4' : '' }));
  const kit = new ToolKit(parseToolsConfig(undefined), { sdk, now: () => 0 }, TOOL_MODULES);
  return { sdk, turn: () => kit.forTurn({ audience: 'owner' })! };
}

describe('sources of failed tool calls', () => {
  it('does not list the address of a call that returned ok false', async () => {
    const tools = fixture().turn();
    const outcome = await tools.execute(ask(bad));

    expect(outcome.result).toMatchObject({ ok: false, source: address(bad) });
    expect(tools.sources).toEqual([]);
    expect(tools.summary()).not.toContain('wolframalpha.com');
    expect(tools.summary()).toContain('wolfram ×1 (1 failed)');
  });

  it('lists the address of a successful call', async () => {
    const tools = fixture().turn();
    await tools.execute(ask(good));

    expect(tools.sources).toEqual([address(good)]);
    expect(tools.summary()).toContain(address(good));
    expect(tools.summary()).not.toContain('failed');
  });

  it.each([[[bad, good]], [[good, bad]]])(
    'lists only the successful call of one turn: %j', async queries => {
      const tools = fixture().turn();
      for (const query of queries) await tools.execute(ask(query));

      expect(tools.sources).toEqual([address(good)]);
      expect(tools.summary()).toContain(address(good));
      expect(tools.summary()).not.toContain(address(bad));
      expect(tools.summary()).toContain('wolfram ×2 (1 failed)');
    });

  it('lists the address of a success answered from the cache in a later turn', async () => {
    const { sdk, turn } = fixture();
    await turn().execute(ask(good));
    const later = turn();
    await later.execute(ask(good));

    expect(sdk).toHaveBeenCalledTimes(1);
    expect(later.events[1]).toMatchObject({ type: 'tool_result', cache_hit: true });
    expect(later.sources).toEqual([address(good)]);
    expect(later.summary()).toContain(address(good));
  });
});
