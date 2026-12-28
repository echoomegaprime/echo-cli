import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

function object(id: number, body: string): string {
 return `${id} 0 obj ${body}\nendobj\n`;
}

function stream(id: number, content: string): string {
 const bytes = Buffer.from(content, 'latin1');
 return object(id, `<< /Length ${bytes.length} >>\nstream\n${content}\nendstream`);
}

function objectStream(id: number, entries: [number, string][], compressed: boolean): string {
 let offset = 0;
 const bodies = entries.map(([, body]) => {
  const entry = { body, offset };
  offset += Buffer.byteLength(body, 'latin1') + 1;
  return entry;
 });
 const header = entries.map(([number], index) => `${number} ${bodies[index].offset}`).join(' ') + ' ';
 const first = Buffer.byteLength(header, 'latin1');
 const plain = Buffer.from(header + bodies.map(entry => entry.body).join(' '), 'latin1');
 const bytes = compressed ? deflateSync(plain) : plain;
 const filter = compressed ? ' /Filter /FlateDecode' : '';
 return object(id, `<< /Type /ObjStm /N ${entries.length} /First ${first} /Length ${bytes.length}${filter} >>\nstream\n${bytes.toString('latin1')}\nendstream`);
}

function contentAndMap(): string {
 return stream(20, 'BT /F1 12 Tf <002B0048004F004F0052> Tj ET') +
  stream(21, '5 beginbfchar\n<002B> <0048>\n<0048> <0065>\n<004F> <006C>\n<0052> <006F>\nendbfchar');
}

function pdf(objects: string): Buffer {
 return Buffer.from('%PDF-1.5\n' + objects + 'trailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');
}

function compositeFont(id: number, withMap = true): string {
 return `<< /Type /Font /Subtype /Type0 /Encoding /Identity-H${withMap ? ` /ToUnicode ${id} 0 R` : ''} >>`;
}

function objectStreamPdf(compressed: boolean, separateFontStream = false, withMap = true): Buffer {
 const page = '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 10 0 R >> >> /Contents 20 0 R >>';
 const fontStream = objectStream(30, [[10, compositeFont(21, withMap)]], compressed);
 return pdf(
  object(1, '<< /Type /Catalog /Pages 2 0 R >>') +
  object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>') +
  (separateFontStream ? objectStream(29, [[3, page]], compressed) + fontStream : objectStream(29, [[3, page], [10, compositeFont(21, withMap)]], compressed)) +
  contentAndMap() +
  (separateFontStream ? '' : '') +
  (separateFontStream && withMap ? '' : '')
 );
}

describe('PDF objects stored in object streams', () => {
 it.each([false, true])('reads a page and Identity-H font from a %scompressed object stream', compressed => {
  expect(extractPdfText(objectStreamPdf(compressed))).toEqual({ extracted: true, text: 'Hello' });
 });

 it('reads the page and font from separate object streams', () => {
  expect(extractPdfText(objectStreamPdf(true, true))).toEqual({ extracted: true, text: 'Hello' });
 });

 it('refuses an Identity-H font in an object stream without ToUnicode', () => {
  expect(extractPdfText(objectStreamPdf(false, false, false))).toMatchObject({ extracted: false, text: '' });
  expect(extractPdfText(objectStreamPdf(false, false, false))).toHaveProperty('reason');
 });

 it('still extracts text with a Type1 font in an object stream', () => {
  const page = '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 10 0 R >> >> /Contents 20 0 R >>';
  const font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  const result = extractPdfText(pdf(
   object(1, '<< /Type /Catalog /Pages 2 0 R >>') + object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>') +
   objectStream(29, [[3, page], [10, font]], true) + stream(20, 'BT /F1 12 Tf (Plain text) Tj ET'),
  ));
  expect(result).toEqual({ extracted: true, text: 'Plain text' });
 });

 it('keeps direct-page text when an object stream cannot be decompressed', () => {
  const broken = object(29, '<< /Type /ObjStm /N 1 /First 4 /Length 4 /Filter /FlateDecode >>\nstream\nnope\nendstream');
  const page = object(3, '<< /Type /Page /Parent 2 0 R /Resources << >> /Contents 20 0 R >>');
  expect(extractPdfText(pdf(
   object(1, '<< /Type /Catalog /Pages 2 0 R >>') + object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>') +
   page + broken + stream(20, 'BT (Direct text) Tj ET'),
  ))).toEqual({ extracted: true, text: 'Direct text' });
 });
});
