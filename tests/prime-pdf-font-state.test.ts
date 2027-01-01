import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

const GLYPHS = '<002B> <0048> <0048> <0065> <004F> <006C> <0052> <006F> <0053> <0021>';

function stream(id: number, content: string, compressed = false): string {
 const plain = Buffer.from(content, 'latin1');
 const bytes = compressed ? deflateSync(plain) : plain;
 const filter = compressed ? ' /Filter /FlateDecode' : '';
 return `${id} 0 obj << /Length ${bytes.length}${filter} >>\nstream\n` +
  `${bytes.toString('latin1')}\nendstream\nendobj\n`;
}

/** F1 is an Identity-H font that maps its codes to "Helo!"; F2 is a plain WinAnsi font. */
function read(content: string, compressed = false, includeMap = true) {
 const fonts = '/Resources << /Font << /F1 2 0 R /F2 5 0 R >> >>';
 const map = includeMap ? ' /ToUnicode 4 0 R' : '';
 const composite = `/Type /Font /Subtype /Type0 /Encoding /Identity-H${map}`;
 const plain = '/Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding';
 return extractPdfText(Buffer.from(
  `%PDF-1.4\n1 0 obj << /Type /Page ${fonts} /Contents 3 0 R >>\nendobj\n` +
  `2 0 obj << ${composite} >>\nendobj\n` +
  stream(3, content, compressed) +
  (includeMap ? stream(4, `5 beginbfchar ${GLYPHS} endbfchar`) : '') +
  `5 0 obj << ${plain} >>\nendobj\n%%EOF\n`,
  'latin1',
 ));
}

describe('PDF selected font state across text objects', () => {
 it.each([false, true])('carries a font into later text objects (compressed %s)', compressed => {
  expect(read('BT /F1 12 Tf <002B0048> Tj ET BT <004F00520053> Tj ET', compressed))
   .toEqual({ extracted: true, text: 'He\nlo!' });
  expect(read('/F1 12 Tf BT <002B0048> Tj ET BT <004F0052> Tj ET', compressed))
   .toEqual({ extracted: true, text: 'He\nlo' });
 });

 it.each([false, true])('restores the font with nested q/Q (compressed %s)', compressed => {
  const content = 'BT /F1 12 Tf <002B> Tj ET q BT /F2 12 Tf (plain) Tj ET ' +
   'q BT /F1 12 Tf <0048> Tj ET Q BT (again) Tj ET Q BT <0052> Tj ET';
  expect(read(content, compressed))
   .toEqual({ extracted: true, text: 'H\nplain\ne\nagain\no' });
 });

 it('does not let an unmatched Q clear the selected font', () => {
  expect(read('/F1 12 Tf Q BT <002B> Tj ET')).toEqual({ extracted: true, text: 'H' });
 });

 it('does not take names or strings between text objects for font operators', () => {
  expect(read('/F1 12 Tf q /F2 12 Tf /Q gs BT (plain) Tj ET Q BT <002B> Tj ET'))
   .toEqual({ extracted: true, text: 'plain\nH' });
  expect(read('/F1 12 Tf /Span << /T (/F2 9 Tf) >> BDC BT <002B> Tj ET EMC'))
   .toEqual({ extracted: true, text: 'H' });
 });

 it.each(['\n', '\r', '\r\n'])('ignores operators in a comment that ends with %j', lineEnd => {
  expect(read(`/F2 12 Tf q BT /F1 12 Tf % Q${lineEnd}<002B> Tj\nET Q`))
   .toEqual({ extracted: true, text: 'H' });
  expect(read(`/F2 12 Tf q BT /F1 12 Tf [<002B> % ] Q${lineEnd}<0048>] TJ\nET Q`))
   .toEqual({ extracted: true, text: 'He' });
 });

 it('restores the font when a comment repeats the next text object', () => {
  const content = '/F2 12 Tf q BT /F1 12 Tf <002B> Tj ET % BT (Hello) Tj ET\n' +
   ' Q BT (Hello) Tj ET';
  expect(read(content)).toEqual({ extracted: true, text: 'H\nHello' });
 });

 it('rejects a carried Identity-H font without a ToUnicode map', () => {
  const result = read('/F1 12 Tf BT <002B> Tj ET', false, false);
  expect(result).toMatchObject({ extracted: false, text: '' });
  expect(result.reason).toContain('ToUnicode');
 });
});
