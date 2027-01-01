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
const TAGS = ['small', 'code', 'u', 'abbr', 'font'];
const PRICE = '<p>$19<small>.99</small></p>';

describe('web_fetch small, code, u, abbr and font tags', () => {
  it.each(TAGS)('joins the text around %s tags', tag => {
    const upper = tag.toUpperCase();
    expect(pageText(`<p>un<${tag}>like</${tag}>ly</p>`).text).toBe('unlikely');
    expect(pageText(`<p>un<${upper}>like</${upper}>ly</p>`).text).toBe('unlikely');
    expect(pageText(`<p>un<${tag} class="x" title='a > b'>like</${tag} >ly</p>`).text)
      .toBe('unlikely');
  });

  it('keeps a price with small cents whole in pageText and web_fetch', async () => {
    expect(pageText(PRICE).text).toBe('$19.99');
    const signal = new AbortController().signal;
    const env = environment(Buffer.from(PRICE));
    const result = await webFetch.run({ url: 'https://example.com/' }, env, signal);
    expect(result).toMatchObject({ ok: true, text: '$19.99' });
  });

  it('keeps code names and plurals whole', () => {
    const html = '<p>Call <code>foo</code>.bar on <abbr title="x">API</abbr>s.</p>';
    expect(pageText(html).text).toBe('Call foo.bar on APIs.');
  });

  it.each(TAGS)('keeps the spaces of the page around and inside %s tags', tag => {
    const html = `<p>a <${tag}>b</${tag}> c<${tag}> d </${tag}>e  <${tag}>  f </${tag}> g</p>`;
    expect(pageText(html).text).toBe('a b c d e f g');
  });

  it('still leaves one space for superscript, subscript, links and images', () => {
    expect(pageText('<p>10<sup>6</sup>m</p>').text).toBe('10 6 m');
    expect(pageText('<p>H<sub>2</sub>O</p>').text).toBe('H 2 O');
    expect(pageText('<p>one<a href="/a">two</a>three</p>').text).toBe('one two three');
    expect(pageText('<p>one<img src="/a.png">two</p>').text).toBe('one two');
  });

  it.each(['code-block', 'small-print', 'u-x', 'abbr-x', 'font-icon'])(
    'still leaves one space for the custom element %s', tag => {
      expect(pageText(`<p>one<${tag}>two</${tag}>three</p>`).text).toBe('one two three');
    },
  );

  it('keeps line breaks and preformatted text as they were', () => {
    const html = '<div><small>One</small></div><div><u>Two</u><br><code>Three</code></div>';
    expect(pageText(html).text).toBe('One\n\nTwo\nThree');
    expect(pageText('<pre><code>  a<u>b</u>\n    c  d</code></pre>').text)
      .toBe('  ab\n    c  d');
  });
});
