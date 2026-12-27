import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TOOLS, ToolKit, webSearch, wolfram, type SdkInvoke,
} from '../src/code/tools/index.js';
import { argsKey } from '../src/code/tools/util.js';

const mega = '10 MW in W', milli = '10 mW in W';
const answers: Record<string, string> = { [mega]: '10000000 watts', [milli]: '0.01 watts' };
const ask = (query: string) => ({ action: 'tool' as const, tool: 'wolfram', args: { query } });
const search = (query: string) => ({ action: 'tool' as const, tool: 'web_search', args: { query } });

function fixture() {
  const sdk = vi.fn<SdkInvoke>(async (capability, _command, options) =>
    capability === 'echo.wolfram.llm'
      ? { ok: true, result: answers[options.query as string] }
      : { results: [{ title: 'A result', url: 'https://example.com/result', content: 'Text' }] });
  const kit = new ToolKit(DEFAULT_TOOLS, { now: () => 1000, sdk }, [webSearch, wolfram]);
  return { sdk, turn: () => kit.forTurn({ audience: 'owner' })! };
}
const queries = (sdk: ReturnType<typeof fixture>['sdk']) => sdk.mock.calls.map(c => c[2].query);

describe('wolfram query letter case', () => {
  it('answers both spellings in one turn and deduplicates only the exact repeat', async () => {
    const { sdk, turn } = fixture(), tools = turn();
    const first = await tools.execute(ask(mega));
    const second = await tools.execute(ask(milli));
    const repeat = await tools.execute(ask(mega));

    expect(queries(sdk)).toEqual([mega, milli]);
    expect(first.result).toMatchObject({ ok: true, query: mega, result: answers[mega] });
    expect(second.result).toMatchObject({ ok: true, query: milli, result: answers[milli] });
    expect(second.result).not.toHaveProperty('deduplicated');
    expect(repeat.result).toMatchObject({ result: answers[mega], deduplicated: true });
  });

  it('keeps the spellings apart across turns and serves an exact repeat from the cache', async () => {
    const { sdk, turn } = fixture();
    await turn().execute(ask(mega));
    const second = await turn().execute(ask(milli));
    const later = turn(), cached = await later.execute(ask(mega));

    expect(queries(sdk)).toEqual([mega, milli]);
    expect(second.result).toMatchObject({ query: milli, result: answers[milli] });
    expect(cached.result).toMatchObject({ query: mega, result: answers[mega] });
    expect(later.events[1]).toMatchObject({ type: 'tool_result', cache_hit: true });
  });

  it('does not share a cached answer when both spellings run in parallel', async () => {
    const { sdk, turn } = fixture();
    const calls = [mega, milli].map(query => ({ tool: 'wolfram', args: { query } }));
    const both = { action: 'tools' as const, calls };
    const expected = { results: [
      { result: { query: mega, result: answers[mega] } },
      { result: { query: milli, result: answers[milli] } },
    ] };

    expect((await turn().execute(both)).result).toMatchObject(expected);
    expect((await turn().execute(both)).result).toMatchObject(expected);
    expect(sdk).toHaveBeenCalledTimes(2);
  });

  it('still shares web_search results across letter case and repeated spaces', async () => {
    const { sdk, turn } = fixture(), tools = turn();
    await tools.execute(search('Echo   CLI'));
    const repeat = await tools.execute(search('echo cli'));

    expect(sdk).toHaveBeenCalledTimes(1);
    expect(repeat.result).toMatchObject({ deduplicated: true });
  });

  it('keys wolfram arguments by their exact text', () => {
    expect(argsKey('wolfram', { query: mega })).not.toBe(argsKey('wolfram', { query: milli }));
    expect(argsKey('wolfram', { query: mega })).toBe(argsKey('wolfram', { query: mega }));
  });
});
