import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

function makePdf(content: string, compressed: boolean): Buffer {
 const bytes = compressed ? deflateSync(Buffer.from(content, 'latin1')) : Buffer.from(content, 'latin1');
 const filter = compressed ? '/Filter /FlateDecode ' : '';
 const head = Buffer.from(
  `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n` +
  `2 0 obj << /Type /Pages /Count 1 /Kids [3 0 R] >> endobj\n` +
  `3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n` +
  `4 0 obj << ${filter}/Length ${bytes.length} >>\nstream\n`,
  'latin1',
 );
 return Buffer.concat([head, bytes, Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')]);
}

describe('PDF text matrix cell spacing', () => {
 it.each([true, false])('separates Tj and TJ cells in %s streams', compressed => {
  const pdf = makePdf(
   'BT 1 0 0 1 72 700 Tm (Rent) Tj 1 0 0 1 300 700 Tm (100) Tj 1 0 0 1 420 700 Tm [(250) 0] TJ ET',
   compressed,
  );

  expect(extractPdfText(pdf)).toEqual({extracted:true,text:'Rent 100 250'});
 });

 it('does not duplicate spaces around moved cells or after a repeated matrix', () => {
  const pdf = makePdf(
   'BT 1 0 0 1 72 700 Tm (A ) Tj 1 0 0 1 300 700 Tm (B) Tj 1 0 0 1 420 700 Tm ( C) Tj '
   + '1 0 0 1 520 700 Tm (D) Tj 1 0 0 1 520 700 Tm (E) Tj ET',
   false,
  );

  expect(extractPdfText(pdf)).toEqual({extracted:true,text:'A B C DE'});
 });

 it('starts a new line for a vertical matrix move without a leading space', () => {
  const pdf = makePdf(
   'BT 1 0 0 1 72 700 Tm (Top) Tj 1 0 0 1 300 680 Tm (Bottom) Tj ET',
   false,
  );

  expect(extractPdfText(pdf)).toEqual({extracted:true,text:'Top\nBottom'});
 });
});
