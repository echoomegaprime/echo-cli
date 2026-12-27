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

describe('PDF text matrix extraction', () => {
 it.each([false, true])('separates Tm lines in %s streams', compressed => {
  const content = 'BT 1 0 0 1 72 720 Tm (Rent 100) Tj 1 0 0 1 72 700 Tm (Tax 200) Tj 1 0 0 1 72 680 Tm (Total 300) Tj ET';
  expect(extractPdfText(makePdf(content, compressed))).toEqual({
   extracted: true,
   text: 'Rent 100\nTax 200\nTotal 300',
  });
 });

 it('separates TJ lines without adding an empty first line', () => {
  const content = 'BT 1 0 0 1 72 720 Tm [(Rent) -200 (100)] TJ 1 0 0 1 72 700 Tm [(Tax) -200 (200)] TJ ET';
  expect(extractPdfText(makePdf(content))).toEqual({ extracted: true, text: 'Rent 100\nTax 200' });
 });

 it('keeps consecutive Tj operators joined and same-height Tm text joined', () => {
  const content = 'BT 1 0 0 1 72 720 Tm (Hel) Tj (lo) Tj 1 0 0 1 72 720 Tm ( there) Tj ET';
  expect(extractPdfText(makePdf(content))).toEqual({ extracted: true, text: 'Hello there' });
 });

 it('preserves existing line-breaking operators and honest empty results', () => {
  expect(extractPdfText(makePdf('BT (One) Tj Td (Two) Tj TD (Three) Tj T* (Four) Tj ET'))).toEqual({
   extracted: true,
   text: 'One\nTwo\nThree\nFour',
  });
  expect(extractPdfText(makePdf('BT 12 Tf ET', false, true))).toMatchObject({ extracted: false, text: '' });
  expect(extractPdfText(makePdf('BT 12 Tf ET'))).toMatchObject({ extracted: false, text: '' });
 });
});
