import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

function makePdf(operators: string, compressed: boolean): Buffer {
 const content = Buffer.from(`BT /F1 12 Tf 72 720 Td ${operators} ET`, 'latin1');
 const bytes = compressed ? deflateSync(content) : content;
 const filter = compressed ? '/Filter /FlateDecode ' : '';
 return Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
  '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
  '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R ' +
  '/Resources << /Font << /F1 4 0 R >> >> >>\nendobj\n' +
  '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica ' +
  '/Encoding /WinAnsiEncoding >>\nendobj\n' +
  `5 0 obj << /Length ${bytes.length} ${filter}>>\nstream\n` +
  bytes.toString('latin1') + '\nendstream\nendobj\n%%EOF\n',
  'latin1',
 );
}

const RAW = 'Don\x92t \x93rely\x94 on 1\x965 \x97 \x80100';
const OCTAL = RAW.replace(/[\x80-\x9f]/g, ch => '\\' + ch.charCodeAt(0).toString(8));
const HEX = Buffer.from(RAW, 'latin1').toString('hex');
const TEXT = 'Don’t “rely” on 1–5 — €100';

describe.each([false, true])('PDF WinAnsiEncoding text (compressed: %s)', compressed => {
 it.each([
  ['octal escapes', `(${OCTAL}) Tj`, TEXT],
  ['raw bytes', `(${RAW}) Tj`, TEXT],
  ['a hexadecimal string', `<${HEX}> Tj`, TEXT],
  ['a TJ array', `[(${OCTAL}) -200 (${RAW}) -200 <${HEX}>] TJ`, `${TEXT} ${TEXT} ${TEXT}`],
 ])('decodes printed characters in %s', (_name, operators, text) => {
  const result = extractPdfText(makePdf(operators, compressed));
  expect(result).toEqual({ extracted: true, text });
  expect(result.text).not.toMatch(/[\u0080-\u009f]/);
 });

 it.each([
  ['bytes from 0xA0 upwards', '(\\351\xa9) Tj <E9A9> Tj', 'é©é©'],
  ['UTF-16BE octal escapes', '(\\376\\377\\001\\222) Tj', 'ƒ'],
  ['UTF-16BE raw bytes', '(\xfe\xff\x01\x92) Tj', 'ƒ'],
  ['a UTF-16BE hexadecimal string', '<FEFF0192> Tj', 'ƒ'],
  ['UTF-16BE with a high byte of 0x80', '<FEFF8001> Tj', '老'],
  ['ASCII, TJ spacing and line breaks', '[(Rent) -200 (1) -20 (00)] TJ T* (Tax) Tj', 'Rent 100\nTax'],
 ])('keeps the present result for %s', (_name, operators, text) => {
  expect(extractPdfText(makePdf(operators, compressed))).toEqual({ extracted: true, text });
 });
});
