import { describe, expect, it } from 'vitest';
import { pageText } from '../src/code/tools/web-fetch.js';

const WINDOWS_1252: [number, string][] = [
  [128, '€'], [130, '‚'], [131, 'ƒ'], [132, '„'], [133, '…'],
  [134, '†'], [135, '‡'], [136, 'ˆ'], [137, '‰'], [138, 'Š'],
  [139, '‹'], [140, 'Œ'], [142, 'Ž'], [145, '‘'], [146, '’'],
  [147, '“'], [148, '”'], [149, '•'], [150, '–'], [151, '—'],
  [152, '˜'], [153, '™'], [154, 'š'], [155, '›'], [156, 'œ'],
  [158, 'ž'], [159, 'Ÿ'],
];

describe('web_fetch numeric references 128 to 159', () => {
  it.each(WINDOWS_1252)('reads %i through windows-1252 in text and title', (code, expected) => {
    const hex = code.toString(16);
    const references = [
      `&#${code};`, `&#x${hex};`, `&#X${hex};`, `&#x${hex.toUpperCase()};`,
      `&#X${hex.toUpperCase()};`,
    ];
    for (const reference of references) {
      expect(pageText(`<head><title>a${reference}b</title></head><p>c${reference}d</p>`))
        .toEqual({ title: `a${expected}b`, text: `c${expected}d` });
    }
  });

  it('keeps the punctuation and currency sign of a sentence', () => {
    expect(pageText('<p>It&#146;s 5 &#150; 10, or &#128;20</p>')).toEqual({
      title: null,
      text: 'It’s 5 – 10, or €20',
    });
  });

  it('leaves other references as they were', () => {
    expect(pageText('<p>&#233; &#8217; &#39; &#65; &amp; &#x7e; &#161; a&#9;b&#10;c</p>').text)
      .toBe('é ’ \' A & ~ ¡ a b\nc');
    expect(pageText('<p>a&#0;b&#31;c&#x110000;d</p>').text).toBe('abcd');
  });
});
