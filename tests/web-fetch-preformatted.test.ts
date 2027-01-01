import { describe, expect, it } from 'vitest';
import { pageText } from '../src/code/tools/web-fetch.js';

describe('web_fetch preformatted text', () => {
  it('keeps indentation, tabs, line endings, and decoded references in pre', () => {
    expect(pageText('<p>Before</p><pre>  def main():\r\n\t&lt;value&gt;\r\n    return 1</pre><p>After</p>')).toEqual({
      title: null,
      text: 'Before\n\n  def main():\n\t<value>\n    return 1\n\nAfter',
    });
  });

  it('removes inline pre tags without adding spaces and strips hidden blocks', () => {
    expect(pageText('<pre><code>def<span>main</span>():</code><!-- hidden --><script>bad()</script><style>.bad{}</style></pre>')).toEqual({
      title: null,
      text: 'defmain():',
    });
  });

  it('keeps ordinary whitespace normalization outside pre', () => {
    expect(pageText('<p>  outside\t  text</p><pre>  inside\n    code</pre><p>  after\t text</p>')).toEqual({
      title: null,
      text: 'outside text\n\n  inside\n    code\n\nafter text',
    });
  });

  it('leaves matching marker-like text outside pre unchanged', () => {
    expect(pageText('<p>before \uE0000\uE001 after</p>')).toEqual({
      title: null,
      text: 'before \uE0000\uE001 after',
    });
  });

  it('does not mistake actual marker-like text for a pre block', () => {
    expect(pageText('<p>before \u0000ECHO_PRE_0\u0000 after</p><pre>  code</pre>')).toEqual({
      title: null,
      text: 'before \u0000ECHO_PRE_0\u0000 after\n\n  code',
    });
  });
});
