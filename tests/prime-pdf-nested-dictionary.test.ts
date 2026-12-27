import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

function streamObject(number: number, content: string, dictionaryTail: string, image = false): string {
 const bytes = deflateSync(Buffer.from(content, 'latin1'));
 const subtype = image ? '/Subtype /Image ' : '';
 return `${number} 0 obj << /Length ${bytes.length} /Filter /FlateDecode ${subtype}${dictionaryTail}>>\nstream\n${bytes.toString('latin1')}\nendstream\nendobj\n`;
}

function makePdf(objects: string): Buffer {
 return Buffer.from(`%PDF-1.4\n${objects}%%EOF\n`, 'latin1');
}

describe('PDF text extraction with nested stream dictionaries', () => {
 it.each([
  '/Resources << /Font << /F1 5 0 R >> >> ',
  '/DecodeParms << /Predictor 1 >> ',
  '/Group << /S /Transparency >> ',
 ])('reads FlateDecode text when the dictionary ends with %s', dictionaryTail => {
  const pdf = makePdf(streamObject(1, 'BT (Nested text) Tj ET', dictionaryTail));
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'Nested text' });
 });

 it('reads a nested dictionary before Length and Filter entries', () => {
  const bytes = deflateSync(Buffer.from('BT (Earlier nested text) Tj ET', 'latin1'));
  const pdf = makePdf(
   `1 0 obj << /Resources << /Font << /F1 5 0 R >> >> /Length ${bytes.length} /Filter /FlateDecode >>\n` +
   `stream\n${bytes.toString('latin1')}\nendstream\nendobj\n`,
  );
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'Earlier nested text' });
 });

 it('returns page and form stream text in file order', () => {
  const pdf = makePdf(
   streamObject(1, 'BT (Page text) Tj ET', '/Resources << /Font << /F1 5 0 R >> >> ') +
   streamObject(2, 'BT (Form text) Tj ET', '/Group << /S /Transparency >> '),
  );
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'Page text\nForm text' });
 });

 it('skips an image stream and still extracts other text', () => {
  const pdf = makePdf(
   streamObject(1, 'BT (Readable text) Tj ET', '/Resources << /Font << /F1 5 0 R >> >> ') +
   streamObject(2, 'BT (Not image text) Tj ET', '/Resources << /Font << /F1 5 0 R >> >> ', true),
  );
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'Readable text' });
 });

 it('reports an image-only PDF as empty', () => {
  const pdf = makePdf(streamObject(1, 'BT (Not image text) Tj ET', '/Resources << /Font << /F1 5 0 R >> >> ', true));
  expect(extractPdfText(pdf)).toMatchObject({ extracted: false, text: '' });
 });

 it('preserves flat and encrypted PDF behavior', () => {
  expect(extractPdfText(makePdf(streamObject(1, 'BT (Flat text) Tj ET', '')))).toEqual({ extracted: true, text: 'Flat text' });
  expect(extractPdfText(makePdf('/Encrypt 9 0 R\n' + streamObject(1, 'BT (Hidden text) Tj ET', '')))).toMatchObject({ extracted: false, text: '' });
 });
});
