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

describe('web_fetch greater-than signs inside quoted attribute values', () => {
  it.each([
    ['<p>One</p><p class="[&>svg]:w-4 lead">Save the file</p>', 'One\n\nSave the file'],
    ["<p>One</p><DIV title='a > b > c'>Two</DIV>", 'One\n\nTwo'],
    ['<p>one<br title="x > y">two<br class=\'a>b\'/>three</p>', 'one\ntwo\nthree'],
    ['<p>Go<a title="Home > Products" href="/p">there</a></p>', 'Go there'],
    ["<p>Now<button onclick='() => go(\"x\")'>Buy</button></p>", 'Now Buy'],
    ['<p>un<span class="[&>b]:x"id="y">like</span>ly</p>', 'unlikely'],
    ['<p>one<img src=/a.png?b=c alt="2 > 1" title=>two</p>', 'one two'],
    ['<p>one<img\n  alt = "1 < 2 > 1"\n  src="/a.png"\n/>two</p>', 'one two'],
  ])('returns no part of the tag and keeps its spacing: %s', (html, expected) => {
    expect(pageText(html).text).toBe(expected);
  });

  it('leaves only the code of a pre block, with its line breaks and indentation', () => {
    const html = '<pre class="[&>code]:p-2"><code title=\'a > b\'>if x:\n'
      + '  <span data-x="1 > 0">go()</span><br class="a>b">\tend</code></pre>';
    expect(pageText(html).text).toBe('if x:\n  go()\n\tend');
  });

  it.each([10, 3000, 40000])('removes an image with a data address of %i characters', size => {
    const src = `data:image/png;base64,${'A'.repeat(size)}`;
    for (const image of [`<img src="${src}" alt="2 > 1">`, `<img src='${src}' alt='2 > 1'/>`]) {
      expect(pageText(`<p>Before</p>${image}<p>After</p>`).text).toBe('Before\n\nAfter');
    }
  });

  it('returns the same clean text through webFetch', async () => {
    const html = '<p class="[&>svg]:w-4 lead">Save the file</p>'
      + '<pre class="[&>code]:p-2">  npm test</pre>';
    const signal = new AbortController().signal;
    const env = environment(Buffer.from(html));
    const result = await webFetch.run({ url: 'https://example.com/' }, env, signal);
    expect(result).toMatchObject({ ok: true, text: 'Save the file\n\n  npm test' });
  });

  it.each([
    ['<p>1 < 2 and 3 > 2, "a > b"</p>', '1 < 2 and 3 > 2, "a > b"'],
    ['<p><a href="/x">one</a> > <a href="/y">two</a></p>', 'one > two'],
  ])('keeps the signs in ordinary text: %s', (html, expected) => {
    expect(pageText(html).text).toBe(expected);
  });

  it.each([
    ['<p title="a > Text stays</p><p>More</p>', 'Text stays\n\nMore'],
    ["<p title='a > Text stays</p><p>More</p>", 'Text stays\n\nMore'],
    ['<p class="x>Text stays</p><p class="y">More</p>', 'Text stays\n\nMore'],
  ])('ends a tag with a missing quote at its first sign: %s', (html, expected) => {
    expect(pageText(html).text).toBe(expected);
  });
});
