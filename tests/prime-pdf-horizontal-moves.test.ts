import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

function makePdf(content: string, compressed = false): Buffer {
 const bytes = compressed ? deflateSync(Buffer.from(content, 'latin1')) : Buffer.from(content, 'latin1');
 const filter = compressed ? '/Filter /FlateDecode ' : '';
 return Buffer.from(
  `%PDF-1.4\n1 0 obj << /Length ${bytes.length} ${filter}>>\nstream\n` +
  bytes.toString('latin1') + '\nendstream\nendobj\n%%EOF\n',
  'latin1',
 );
}

describe('PDF horizontal text moves', () => {
 it.each([false, true])('keeps zero-height Td and TD text on one line in %s streams', compressed => {
  const content = 'BT (Invoice ) Tj 60 0 Td [(total) 0 ( 500)] TJ 60.5 0.0 TD ( paid) Tj ET';
  expect(extractPdfText(makePdf(content, compressed))).toEqual({
   extracted: true,
   text: 'Invoice total 500 paid',
  });
 });

 it('breaks on vertical Td and TD moves, including horizontal movement', () => {
  const content = 'BT (Invoice) Tj -60 -14 Td (total) Tj 60 0 TD (500) Tj ET';
  expect(extractPdfText(makePdf(content))).toEqual({ extracted: true, text: 'Invoice\ntotal 500' });
 });

 it('preserves T* and no-operand Td line breaks without an empty first line', () => {
  const content = 'BT 60 0 Td (One) Tj T* (Two) Tj Td (Three) Tj ET';
  expect(extractPdfText(makePdf(content))).toEqual({ extracted: true, text: 'One\nTwo\nThree' });
 });
});
