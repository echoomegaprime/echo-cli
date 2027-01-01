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
const PRICE = '<p>Price: <span>$1</span><span>,299</span></p>';

describe('web_fetch inline formatting tags', () => {
  it.each(['b', 'strong', 'i', 'em', 'mark', 'span'])('joins the text around %s tags', tag => {
    const upper = tag.toUpperCase();
    expect(pageText(`<p>un<${tag}>like</${tag}>ly</p>`).text).toBe('unlikely');
    expect(pageText(`<p>un<${upper}>like</${upper}>ly</p>`).text).toBe('unlikely');
    expect(pageText(`<p>un<${tag} class="x" title='y'>like</${tag} >ly</p>`).text)
      .toBe('unlikely');
    expect(pageText(`<p>Total <${tag}>42</${tag}>.</p>`).text).toBe('Total 42.');
  });

  it.each(['<wbr>', '<WBR>', '<wbr/>', '<wbr class="x">'])('joins the text around %s', tag => {
    expect(pageText(`<p>super${tag}script</p>`).text).toBe('superscript');
  });

  it('keeps a price in neighbouring spans whole in pageText and web_fetch', async () => {
    expect(pageText(PRICE).text).toBe('Price: $1,299');
    const signal = new AbortController().signal;
    const env = environment(Buffer.from(PRICE));
    const result = await webFetch.run({ url: 'https://example.com/' }, env, signal);
    expect(result).toMatchObject({ ok: true, text: 'Price: $1,299' });
  });

  it('keeps the spaces of the page, reduced to one', () => {
    expect(pageText('<p>a <b>b</b> c<i> d </i>e <em>  f </em> g</p>').text).toBe('a b c d e f g');
  });

  it('keeps the line breaks of block elements and br', () => {
    const html = '<div><b>One</b></div><div><span>Two</span><br><em>Three</em></div>';
    expect(pageText(html).text).toBe('One\n\nTwo\nThree');
    expect(pageText('<span><p>One</p></span><i><p>Two</p></i>').text).toBe('One\n\nTwo');
  });

  it('still leaves one space for an image and for other elements', () => {
    expect(pageText('<p>one<img src="/a.png">two</p>').text).toBe('one two');
    expect(pageText('<p><b>one</b><img src="/a.png"><b>two</b></p>').text).toBe('one two');
    expect(pageText('<p>one<i-con></i-con>two</p>').text).toBe('one two');
  });

  it('leaves preformatted text as it was', () => {
    expect(pageText('<pre>  a<b>b</b>\n    <span>c</span> d</pre>').text).toBe('  ab\n    c d');
  });

  it('does not read an ampersand and a name from separate elements as a reference', () => {
    const html = '<p>&<b>lt;</b> &am<i>p</i>; &amp;<b>gt;</b> A&amp;<b>B</b></p>';
    expect(pageText(html).text).toBe('&lt; &amp; &gt; A&B');
  });
});
