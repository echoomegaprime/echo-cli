import { describe, expect, it } from 'vitest';
import { pageText, webFetch } from '../src/code/tools/web-fetch.js';

const environment = (body: Buffer) => ({
  now: () => 0,
  skillRoots: [],
  mcpAllow: [],
  crystal: false,
  lookup: async () => ['93.184.216.34'],
  transport: async () => ({
    status: 200, headers: { 'content-type': 'text/html' }, body, truncated: false,
  }),
});

describe('web_fetch literal less-than signs', () => {
  it.each([
    ['Use x < 5 and y > 3 here', 'Use x < 5 and y > 3 here'],
    ['Keep the dose < 5 mg per day. Never exceed <b>10 mg</b> in total.', 'Keep the dose < 5 mg per day. Never exceed 10 mg in total.'],
    ['Stop if a <= b and c >= d today', 'Stop if a <= b and c >= d today'],
    ['I <3 <a href="/x">cats</a> a lot', 'I <3 cats a lot'],
  ])('keeps prose after a less-than sign: %s', (source, expected) => {
    expect(pageText(`<p>${source}</p>`).text).toBe(expected);
  });

  it('returns literal less-than prose through webFetch without truncating it', async () => {
    const body = Buffer.from('<p>Keep the dose < 5 mg per day. Never exceed <b>10 mg</b> in total.</p>');
    const result = await webFetch.run({ url: 'https://example.com/' }, environment(body), new AbortController().signal);
    expect(result).toMatchObject({
      ok: true,
      text: 'Keep the dose < 5 mg per day. Never exceed 10 mg in total.',
      truncated: false,
    });
  });

  it('still removes markup declarations and tags with less-than signs in attributes', () => {
    const html = '<!doctype html><?xml version="1.0"?><p title="a < b">Text</p><!-- hidden --><SCRIPT>gone()</SCRIPT><Style>also gone</Style>';
    expect(pageText(html).text).toBe('Text');
  });
});
