import { describe, expect, it } from 'vitest';
import { FETCH_MAX_BYTES, pageText, webFetch } from '../src/code/tools/web-fetch.js';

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
const inline = (size: number) => `data:image/png;base64,${'A'.repeat(size)}`;
const page = (image: string) => `<p>Before</p>${image}<p>After</p>`;
const words = 'word '.repeat(600);

describe('web_fetch long tags', () => {
  it.each([
    ['double-quoted', (src: string) => `<img src="${src}" alt="x">`],
    ['single-quoted', (src: string) => `<IMG alt='x' src='${src}' />`],
    ['unquoted', (src: string) => `<img src=${src} alt=x>`],
    ['followed by a less-than sign', (src: string) => `<img src="${src}" alt="1 < 2">`],
    ['followed by a greater-than sign', (src: string) => `<img src="${src}" alt="2 > 1">`],
  ])('gives the same text for a long and a short address: %s', (_name, image) => {
    const long = pageText(page(image(inline(3000))));
    expect(long).toEqual(pageText(page(image('/a.png'))));
    expect(long.text).not.toContain('AAAA');
  });

  it('returns the paragraphs around a 40000 character inline image without truncation', async () => {
    const body = Buffer.from(page(`<img src="${inline(40000)}">`));
    const signal = new AbortController().signal;
    const result = await webFetch.run({ url: 'https://example.com/' }, environment(body), signal);
    expect(result).toMatchObject({ ok: true, text: 'Before\n\nAfter', truncated: false });
  });

  it.each([
    `1 < 2 ${words}> tail`,
    `a <b ${words}> tail`,
    `a <b when x = 5 and y="z" ${words}> tail`,
    `a <b said="${words}> tail`,
  ])('keeps an ordinary less-than sign far from the next closing bracket (case %#)', text => {
    expect(pageText(text).text).toBe(text);
  });

  it('keeps the words between an ordinary less-than sign and a later tag', () => {
    expect(pageText(`a <b ${words}<b>bold</b> tail`).text).toBe(`a <b ${words}bold tail`);
    expect(pageText(`a <b ${words}<img src="${inline(3000)}"> tail`).text)
      .toBe(`a <b ${words}tail`);
  });

  it('stays bounded for a full-size page of tags that never close', () => {
    const open = '<a b="';
    const html = open.repeat(Math.floor(FETCH_MAX_BYTES / open.length));
    const started = performance.now();
    const { text } = pageText(html);
    expect(performance.now() - started).toBeLessThan(5000);
    expect(text === html).toBe(true);
  }, 20000);
});
