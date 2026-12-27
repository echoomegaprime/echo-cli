import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_TOOLS, ToolKit, webFetch, webSearch } from '../src/code/tools/index.js';
import { argsKey } from '../src/code/tools/util.js';

const firstAddress = 'https://example.com/watch?v=AbC';
const secondAddress = 'https://example.com/watch?v=aBc';

function fixture() {
  let now = 1000;
  const requests: string[] = [];
  const sdk = vi.fn(async () => ({ results: [{ title: 'A result', url: 'https://example.com/result', content: 'Search result' }] }));
  const transport = vi.fn(async (url: URL) => {
    requests.push(url.toString());
    return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from(`<p>${url.searchParams.get('v')}</p>`), truncated: false };
  });
  const kit = new ToolKit(DEFAULT_TOOLS, {
    now: () => now,
    sdk,
    lookup: async () => ['93.184.216.34'],
    transport,
  }, [webSearch, webFetch]);
  return { kit, requests, sdk, transport, advance: (ms: number) => { now += ms; } };
}

describe('web_fetch URL cache and deduplication keys', () => {
  it('keeps different path or query casing independent while deduplicating an exact repeat', async () => {
    const { kit, requests } = fixture();
    const turn = kit.forTurn({ audience: 'owner' })!;
    const first = await turn.execute({ action: 'tool', tool: 'web_fetch', args: { url: firstAddress } });
    const second = await turn.execute({ action: 'tool', tool: 'web_fetch', args: { url: secondAddress } });
    const repeat = await turn.execute({ action: 'tool', tool: 'web_fetch', args: { url: firstAddress } });

    expect(requests).toEqual([firstAddress, secondAddress]);
    expect((first.result as { text: string }).text).toBe('AbC');
    expect((second.result as { text: string }).text).toBe('aBc');
    expect((repeat.result as { deduplicated?: boolean }).deduplicated).toBe(true);
  });

  it('does not share web_fetch results between turns when URL casing differs', async () => {
    const { kit, requests } = fixture();
    await kit.forTurn({ audience: 'owner' })!.execute({ action: 'tool', tool: 'web_fetch', args: { url: firstAddress } });
    const result = await kit.forTurn({ audience: 'owner' })!.execute({ action: 'tool', tool: 'web_fetch', args: { url: secondAddress } });
    const cached = await kit.forTurn({ audience: 'owner' })!.execute({ action: 'tool', tool: 'web_fetch', args: { url: firstAddress } });

    expect(requests).toEqual([firstAddress, secondAddress]);
    expect((result.result as { text: string }).text).toBe('aBc');
    expect((cached.result as { text: string }).text).toBe('AbC');
  });

  it('keeps parallel web_fetch responses tied to their own URL', async () => {
    const { kit, requests } = fixture();
    const result = await kit.forTurn({ audience: 'owner' })!.execute({ action: 'tools', calls: [
      { tool: 'web_fetch', args: { url: firstAddress } },
      { tool: 'web_fetch', args: { url: secondAddress } },
    ] });
    const results = (result.result as { results: Array<{ result: { text: string } }> }).results;

    expect(requests).toEqual([firstAddress, secondAddress]);
    expect(results.map(entry => entry.result.text)).toEqual(['AbC', 'aBc']);
  });

  it('continues normalizing web_search queries without conflating tools or argument order', async () => {
    const { kit, sdk } = fixture();
    const turn = kit.forTurn({ audience: 'owner' })!;
    await turn.execute({ action: 'tool', tool: 'web_search', args: { query: 'Echo   CLI' } });
    const repeat = await turn.execute({ action: 'tool', tool: 'web_search', args: { query: ' echo cli ' } });

    expect(sdk).toHaveBeenCalledTimes(1);
    expect((repeat.result as { deduplicated?: boolean }).deduplicated).toBe(true);
    expect(argsKey('web_search', { query: 'Echo CLI', max_results: 5 })).toBe(argsKey('web_search', { max_results: 5, query: ' echo   cli ' }));
    expect(argsKey('web_search', { query: 'Echo CLI' })).not.toBe(argsKey('web_fetch', { url: 'Echo CLI' }));
  });
});
