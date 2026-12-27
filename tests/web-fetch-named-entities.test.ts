import { describe, expect, it } from 'vitest';
import { pageText } from '../src/code/tools/web-fetch.js';

describe('web_fetch HTML 4 named entities', () => {
  it('decodes named references in both title and text', () => {
    expect(pageText('<head><title>It&rsquo;s caf&eacute; &ndash; &euro;100</title></head><p>&ldquo;na&iuml;ve&rdquo; &mdash; &copy; &reg; &trade; &deg; &times; &frac12; &sup2; &there4; &bull; &middot; &laquo;x&raquo; &sect; &rarr; &alpha;</p>')).toEqual({
      title: 'It’s café – €100',
      text: '“naïve” — © ® ™ ° × ½ ² ∴ • · «x» § → α',
    });
  });

  it('preserves case-sensitive standard names and unknown names', () => {
    expect(pageText('<p>&Eacute; &eacute; &Alpha; &alpha; &Dagger; &dagger; &rArr; &rarr; &EACUTE; &madeupname; &constructor; &toString;</p>')).toEqual({
      title: null,
      text: 'É é Α α ‡ † ⇒ → &EACUTE; &madeupname; &constructor; &toString;',
    });
  });

  it('keeps legacy names case-insensitive and decodes only once', () => {
    expect(pageText('<p>&AMP; &LT; &gt; &quot; &apos; &NBSP; &amp;eacute; &amp;lt;</p>')).toEqual({
      title: null,
      text: '& < > " \' &eacute; &lt;',
    });
  });
});
