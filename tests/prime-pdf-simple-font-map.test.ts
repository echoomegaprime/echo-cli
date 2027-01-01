import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

interface Options { subtype?: string; compressed?: boolean; extra?: string }

const CAT = '3 beginbfchar\n<21> <0043>\n<22> <0061>\n<23> <0074>\nendbfchar';
const LOW_CAT = '3 beginbfchar\n<01> <0043>\n<02> <0061>\n<03> <0074>\nendbfchar';

function object(id: number, body: string): string {
 return `${id} 0 obj ${body}\nendobj\n`;
}

function stream(id: number, content: string, compressed = false, entries = ''): string {
 const plain = Buffer.from(content, 'latin1');
 const bytes = compressed ? deflateSync(plain) : plain;
 const filter = compressed ? ' /Filter /FlateDecode' : '';
 const dictionary = `<< /Length ${bytes.length}${filter}${entries} >>`;
 return object(id, `${dictionary}\nstream\n${bytes.toString('latin1')}\nendstream`);
}

/** F1 refers to the map in object 4, which exists only when sections are given; F2 has no map. */
function read(content: string, sections?: string, options: Options = {}) {
 const { subtype = '/TrueType', compressed = false, extra = '' } = options;
 const fonts = '/Resources << /Font << /F1 2 0 R /F2 5 0 R >> >>';
 const cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin begincmap\n' +
  `1 begincodespacerange <00> <FF> endcodespacerange\n${sections}\nendcmap end end`;
 return extractPdfText(Buffer.from(
  '%PDF-1.4\n' + object(1, `<< /Type /Page ${fonts} /Contents 3 0 R >>`) +
  object(2, `<< /Type /Font /Subtype ${subtype} /ToUnicode 4 0 R >>`) +
  stream(3, content) +
  (sections === undefined ? '' : stream(4, cmap, compressed)) +
  object(5, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>') +
  `${extra}%%EOF\n`,
  'latin1',
 ));
}

const variants = ['/TrueType', '/Type1'].flatMap(subtype =>
 [false, true].map(compressed => ({ subtype, compressed })));

describe('PDF one-byte fonts with a ToUnicode map', () => {
 it.each(variants)('reads $subtype text, compressed map: $compressed', options => {
  for (const show of ['(!"#) Tj', '<212223> Tj', '[(!) -10 <22> (#)] TJ']) {
   expect(read(`BT /F1 12 Tf ${show} ET`, CAT, options))
    .toEqual({ extracted: true, text: 'Cat' });
  }
  for (const show of ['(\\001\\002\\003) Tj', '<010203> Tj', '[(\\001) <02> (\\003)] TJ']) {
   expect(read(`BT /F1 12 Tf ${show} ET`, LOW_CAT, options))
    .toEqual({ extracted: true, text: 'Cat' });
  }
 });

 it('reads ranges, lists and targets of more than one character', () => {
  const ranges = '<01> <03> <0061>\n<21> <23> [<0043> <00660069> <0074>]';
  const sections = `2 beginbfrange\n${ranges}\nendbfrange\n` +
   '2 beginbfchar\n<30> <00660069>\n<31> <0066 006C>\nendbfchar';
  expect(read('BT /F1 12 Tf <0102032122233031> Tj ET', sections))
   .toEqual({ extracted: true, text: 'abcCfitfifl' });
 });

 it('reads bytes that the map does not list as WinAnsi text', () => {
  expect(read('BT /F1 12 Tf (!"# \\200 A) Tj ET', CAT))
   .toEqual({ extracted: true, text: 'Cat € A' });
 });

 it.each(['/TrueType', '/Type1'])('reads %s as WinAnsi without a usable map', subtype => {
  const content = 'BT /F1 12 Tf (Plain \\223text\\224) Tj ET';
  const plain = { extracted: true, text: 'Plain “text”' };
  expect(read(content, undefined, { subtype })).toEqual(plain);
  expect(read(content, '0 beginbfchar\nendbfchar', { subtype })).toEqual(plain);
 });

 it('reads each piece of text on a page with its own font', () => {
  const content = 'BT /F1 12 Tf (!"#) Tj ET BT /F2 12 Tf (!"#) Tj ET BT /F1 12 Tf (#) Tj ET';
  expect(read(content, CAT)).toEqual({ extracted: true, text: 'Cat\n!"#\nt' });
 });

 it('reads a form with its own font when a page maps the same font name', () => {
  const entries = ' /Subtype /Form /Resources << /Font << /F1 5 0 R >> >>';
  const extra = stream(6, 'BT /F1 12 Tf (Hi!) Tj ET', false, entries);
  expect(read('BT /F1 12 Tf (!"#) Tj ET', CAT, { extra }))
   .toEqual({ extracted: true, text: 'Cat\nHi!' });
 });

 it('keeps the two-byte codes of a Type0 Identity-H font', () => {
  const subtype = '/Type0 /Encoding /Identity-H';
  const content = 'BT /F1 12 Tf <00210022> Tj ET';
  const sections = '2 beginbfchar\n<0021> <0048>\n<0022> <0069>\nendbfchar';
  expect(read(content, sections, { subtype })).toEqual({ extracted: true, text: 'Hi' });
  const missing = read(content, undefined, { subtype });
  expect(missing).toMatchObject({ extracted: false, text: '' });
  expect(missing.reason).toContain('ToUnicode');
 });
});
