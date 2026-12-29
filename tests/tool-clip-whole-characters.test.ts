import { describe, expect, it } from 'vitest';
import { webSearch, type ToolEnvironment } from '../src/code/tools/index.js';
import { clip, compact } from '../src/code/tools/util.js';

const EMOJI = '\u{1F600}';
// With the u flag, paired surrogates are read as one character, so only lone halves match.
const LONE_SURROGATE = /\p{Surrogate}/u;
const across = (limit: number) => 'a'.repeat(limit - 1) + EMOJI + 'b'.repeat(20);

describe('shortened tool text keeps characters whole', () => {
  it('leaves out an emoji that lies across the limit and counts it as truncated', () => {
    expect(clip(`abc${EMOJI}def`, 4)).toBe('abc…[truncated 5 chars]');
    expect(clip(`${EMOJI}${EMOJI}`, 3)).toBe(`${EMOJI}…[truncated 2 chars]`);
    expect(clip(EMOJI, 1)).toBe('…[truncated 2 chars]');
  });

  it('keeps an emoji that ends right at the limit', () => {
    expect(clip(`abc${EMOJI}def`, 5)).toBe(`abc${EMOJI}…[truncated 3 chars]`);
  });

  it('cuts at the limit when no emoji lies across it', () => {
    expect(clip('abcdef', 4)).toBe('abcd…[truncated 2 chars]');
    expect(clip(`abc${EMOJI}`, 3)).toBe('abc…[truncated 2 chars]');
    expect(clip('abc', 0)).toBe('…[truncated 3 chars]');
  });

  it('returns text within the limit unchanged', () => {
    expect(clip(`abc${EMOJI}`, 5)).toBe(`abc${EMOJI}`);
    expect(clip(`abc${EMOJI}`, 6)).toBe(`abc${EMOJI}`);
  });

  it('keeps web search titles and snippets free of half emoji', async () => {
    const row = { title: across(300), url: 'https://example.com/', content: across(600) };
    const env: ToolEnvironment = {
      sdk: async () => ({ results: [row] }),
      skillRoots: [], mcpAllow: [], crystal: false, now: () => 0,
    };
    const result = await webSearch.run({ query: 'x' }, env, new AbortController().signal);
    const [found] = result.results as Array<{ title: string; snippet: string }>;

    expect(found.title).toBe(`${'a'.repeat(299)}…[truncated 22 chars]`);
    expect(found.snippet).toBe(`${'a'.repeat(599)}…[truncated 22 chars]`);
  });

  // At 100 characters even the shortest string is too long, so an excerpt is returned instead.
  it.each([100, 120, 600])('compacts emoji text to whole characters within %i', budget => {
    for (const start of ['', 'a']) {
      const text = JSON.stringify(compact(start + EMOJI.repeat(400), budget));

      expect(text).toContain('[truncated');
      // JSON text spells a lone half as an escape, so the parsed value is checked too.
      expect(JSON.stringify(Object.values({ value: JSON.parse(text) }))).not.toContain('\\ud83d');
      expect(text).not.toMatch(LONE_SURROGATE);
      expect(text.length).toBeLessThanOrEqual(budget);
    }
  });
});
