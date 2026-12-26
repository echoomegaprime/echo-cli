import { describe, expect, it } from 'vitest';
import { pageText } from '../src/code/tools/web-fetch.js';

describe('web_fetch entity decoding', () => {
  it('turns numeric tab, newline and carriage return references into whitespace', () => {
    expect(pageText('<p>alpha&#9;beta&#10;gamma&#13;delta</p>')).toEqual({
      title: null,
      text: 'alpha beta\ngamma delta',
    });
    expect(pageText('<title>alpha&#x9;beta&#xA;gamma&#xD;delta</title>')).toEqual({
      title: 'alpha beta gamma delta',
      text: 'alpha beta\ngamma delta',
    });
  });

  it('leaves names inherited from Object unchanged', () => {
    expect(pageText('<p>a &constructor; b &toString; c</p>')).toEqual({
      title: null,
      text: 'a &constructor; b &toString; c',
    });
  });

  it('continues decoding supported references', () => {
    expect(pageText('<p>&amp; &lt; &gt; &quot; &apos; &nbsp; &#39;</p>')).toEqual({
      title: null,
      text: '& < > " \' \'',
    });
  });
});
