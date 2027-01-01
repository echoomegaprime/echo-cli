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
const filledLines = (text: string) => text.split('\n').filter(line => line.trim());

describe('web_fetch line tags in preformatted text', () => {
  it.each(['<br>', '<BR>', '<br/>', '<br />', '<br class="x">', '<Br\nid=x>'])(
    'turns %j into exactly one newline and keeps the indentation after it', tag => {
      expect(pageText(`<pre>a${tag}b</pre>`).text).toBe('a\nb');
      expect(pageText(`<pre>a${tag}  b${tag}\tc${tag}${tag}d</pre>`).text)
        .toBe('a\n  b\n\tc\n\nd');
    },
  );

  it.each(['div', 'p', 'li', 'DIV', 'P', 'LI'])('puts each %s on its own line', tag => {
    const wrap = (line: string) => `<${tag} class="line">${line}</${tag}>`;
    const lines = ['  if x:', '\tgo()', '    <b>st</b>op()', 'end'];
    expect(filledLines(pageText(`<pre>${lines.map(wrap).join('')}</pre>`).text))
      .toEqual(['  if x:', '\tgo()', '    stop()', 'end']);
  });

  it('separates the lines of a numbered list inside code', () => {
    const html = '<pre><code><ol><li>cd app</li><li>  ls</li></ol></code></pre>';
    expect(filledLines(pageText(html).text)).toEqual(['cd app', '  ls']);
  });

  it('shows the same line breaks in the web_fetch result', async () => {
    const body = Buffer.from('<p>Run</p><pre>cd app<br>\tnpm test<BR/>  ls</pre><p>Done</p>');
    const signal = new AbortController().signal;
    const result = await webFetch.run({ url: 'https://example.com/' }, environment(body), signal);
    expect(result).toMatchObject({ ok: true, text: 'Run\n\ncd app\n\tnpm test\n  ls\n\nDone' });
  });

  it('still removes inline tags and tags whose name only starts like a line tag', () => {
    expect(pageText('<pre><code>a<span>b</span><b>c</b></code><br-x>d<param>e</pre>').text)
      .toBe('abcde');
  });

  it('keeps the line endings of the page next to tags', () => {
    expect(pageText('<pre>a\r\n  b\n\tc<span>\r</span>\nd</pre>').text).toBe('a\n  b\n\tc\nd');
    expect(pageText('<pre>a\r<br>b<br>\r\nc</pre>').text).toBe('a\n\nb\n\nc');
  });

  it('keeps a br tag written with character references as text', () => {
    expect(pageText('<pre>a&lt;br&gt;b&#60;br/&#62;c</pre>').text).toBe('a<br>b<br/>c');
  });

  it('leaves text outside pre as it was', () => {
    expect(pageText('<p>a<br>  b\t c</p><div>d</div><pre>e<br>  f</pre>').text)
      .toBe('a\nb c\n\nd\n\ne\n  f');
  });
});
