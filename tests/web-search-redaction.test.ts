import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TOOLS, TOOL_MODULES, ToolKit, webSearch, type SdkInvoke,
} from '../src/code/tools/index.js';

type Found = { title: string; url: string; snippet: string; date: string; score?: number };
const key = () => [
  '-----BEGIN ',
  'RSA PRIVATE KEY-----\n',
  'Z'.repeat(80),
  '\n-----END ',
  'RSA PRIVATE KEY-----',
].join('');
const token = () => ['g', 'hp_', 'Q'.repeat(36)].join('');
const ordinary = (times: number) => 'ordinary '.repeat(times);
const returning = (value: unknown) => vi.fn<SdkInvoke>().mockResolvedValue(value);
const row = (fields: Record<string, unknown>) =>
  ({ title: 'Title', url: 'https://example.com/one', ...fields });
const search = async (body: unknown) => {
  const env = {
    sdk: returning(body), crystal: false, skillRoots: [], mcpAllow: [], now: () => 0,
  };
  const result = await webSearch.run({ query: 'notes' }, env, new AbortController().signal);
  return { result, found: result.results as Found[] };
};

describe('web_search redaction', () => {
  it.each(['content', 'snippet', 'description'])(
    'redacts a key block in %s that crosses the snippet cap', async field => {
      const { found } = await search({
        results: [row({ [field]: `${ordinary(60)}${key()} after` })],
      });
      expect(found[0].snippet).toContain(ordinary(60));
      expect(found[0].snippet).not.toContain('Z');
    });

  it('redacts a key block that crosses the answer cap', async () => {
    const { result } = await search({ results: [], answer: `${ordinary(160)}${key()} after` });
    expect(result.ok).toBe(true);
    expect(result.answer).toContain(ordinary(160));
    expect(result.answer).not.toContain('Z');
  });

  it('redacts a token that crosses the title, snippet or answer cap', async () => {
    const { result, found } = await search({
      results: [row({
        title: `${ordinary(32)}${token()}`, content: `${ordinary(65)}${token()}`,
      })],
      answer: `${ordinary(165)}${token()}`,
    });
    expect(found[0].title).toContain(ordinary(32));
    expect(found[0].title).not.toContain('Q');
    expect(found[0].snippet).toContain(ordinary(65));
    expect(found[0].snippet).not.toContain('Q');
    expect(result.answer).toContain(ordinary(165));
    expect(result.answer).not.toContain('Q');
  });

  it('keeps the pieces out of the runtime result, the events and the cache', async () => {
    const sdk = returning({
      results: [
        row({ content: `${ordinary(60)}${key()}` }),
        row({ title: `${ordinary(32)}${token()}`, content: `${ordinary(65)}${token()}` }),
      ],
      answer: `${ordinary(160)}${key()}`,
    });
    const kit = new ToolKit(DEFAULT_TOOLS, { sdk, now: () => 0 }, TOOL_MODULES);
    for (const status of ['returned', 'cached']) {
      const tools = kit.forTurn({ audience: 'owner' });
      const outcome = await tools!.execute({
        action: 'tool', tool: 'web_search', args: { query: 'notes' },
      });
      expect(tools!.events.at(-1)?.evidence).toEqual({ status });
      for (const text of [JSON.stringify(outcome.result), JSON.stringify(tools!.events)]) {
        expect(text).toContain('ordinary ordinary');
        expect(text).not.toContain('ZZ');
        expect(text).not.toContain('QQ');
      }
    }
    expect(sdk).toHaveBeenCalledTimes(1);
  });

  it('keeps short ordinary fields unchanged and still clips long ordinary snippets', async () => {
    const long = 'x'.repeat(2400);
    const { result, found } = await search({
      results: [
        row({ content: 'A short snippet', published_date: '2026-11-04', score: 0.5 }),
        row({ content: long }),
      ],
      answer: 'A short answer',
    });
    expect(result).toMatchObject({ ok: true, answer: 'A short answer' });
    expect(found[0]).toEqual({
      rank: 1, title: 'Title', url: 'https://example.com/one',
      snippet: 'A short snippet', date: '2026-11-04', score: 0.5,
    });
    expect(found[1].snippet.startsWith('x'.repeat(600))).toBe(true);
    expect(found[1].snippet.length).toBeLessThan(long.length);
  });

  it('still reports a search without results and answer as not ok', async () => {
    expect((await search({ results: [] })).result.ok).toBe(false);
  });
});
