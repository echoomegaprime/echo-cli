import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

function makePdf(content: string, compressed = false, encrypted = false): Buffer {
 const bytes = compressed ? deflateSync(Buffer.from(content, 'latin1')) : Buffer.from(content, 'latin1');
 const filter = compressed ? '/Filter /FlateDecode ' : '';
 return Buffer.from(
  `%PDF-1.4\n1 0 obj << ${encrypted ? '/Encrypt 9 0 R ' : ''}/Length ${bytes.length} ${filter}>>\nstream\n` +
  bytes.toString('latin1') + '\nendstream\nendobj\n%%EOF\n',
  'latin1',
 );
}

describe('PDF text block extraction', () => {
 it('keeps ET in printed text and joins lines', () => {
  const pdf = makePdf('BT (NET INCOME 500) Tj T* (Total 900) Tj ET');
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'NET INCOME 500\nTotal 900' });
 });

 it('handles compressed streams, multiple blocks, escaped strings and TJ spacing', () => {
  const content = 'BT (ASSET LIST) Tj ET BT [(ASS) -20 (ET LIST)] TJ T* (MARKET \\(CAP\\)) Tj ET';
  expect(extractPdfText(makePdf(content, true))).toEqual({
   extracted: true,
   text: 'ASSET LIST\nASSET LIST\nMARKET (CAP)',
  });
 });

 it('does not treat strings outside a text block as extracted text', () => {
  const pdf = makePdf('(OUTSIDE ET) Tj BT (INSIDE) Tj ET');
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'INSIDE' });
 });

 it('reports encrypted and string-free PDFs honestly', () => {
  expect(extractPdfText(makePdf('BT 12 Tf ET', false, true))).toMatchObject({ extracted: false, text: '' });
  expect(extractPdfText(makePdf('BT 12 Tf ET'))).toMatchObject({ extracted: false, text: '' });
  expect(extractPdfText(makePdf('BT (BUDGET) Tj ET'))).toMatchObject({ extracted: true, text: 'BUDGET' });
 });
});
