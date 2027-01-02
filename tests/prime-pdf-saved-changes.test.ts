import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

interface PdfObject { id: number; body: string }

const CATALOG: PdfObject = { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' };

function pageTree(...kids: number[]): PdfObject {
 const refs = kids.map(id => `${id} 0 R`).join(' ');
 return { id: 2, body: `<< /Type /Pages /Kids [${refs}] /Count ${kids.length} >>` };
}

function page(id: number, ...contents: number[]): PdfObject {
 const refs = contents.map(content => `${content} 0 R`).join(' ');
 return { id, body: `<< /Type /Page /Parent 2 0 R /Contents [${refs}] >>` };
}

function streamBody(content: string, compressed: boolean): string {
 const plain = Buffer.from(content, 'latin1');
 const bytes = compressed ? deflateSync(plain) : plain;
 const filter = compressed ? ' /Filter /FlateDecode' : '';
 return `<< /Length ${bytes.length}${filter} >>\nstream\n${bytes.toString('latin1')}\nendstream`;
}

/** Writes each save behind the earlier ones, with its own cross-reference table and trailer. */
function makePdf(saves: PdfObject[][], start = '%PDF-1.4\n'): Buffer {
 let text = start, previous = '';
 for (const objects of saves) {
  let table = 'xref\n0 1\n0000000000 65535 f \n';
  for (const { id, body } of objects) {
   table += `${id} 1\n${String(text.length).padStart(10, '0')} 00000 n \n`;
   text += `${id} 0 obj\n${body}\nendobj\n`;
  }
  const tableStart = text.length;
  text += `${table}trailer\n<< /Size 10 /Root 1 0 R${previous} >>\n` +
   `startxref\n${tableStart}\n%%EOF\n`;
  previous = ` /Prev ${tableStart}`;
 }
 return Buffer.from(text, 'latin1');
}

describe.each([false, true])('PDF saved again after a change, compressed %s', compressed => {
 const content = (id: number, operators: string): PdfObject =>
  ({ id, body: streamBody(operators, compressed) });
 const show = (id: number, text: string): PdfObject => content(id, `BT (${text}) Tj ET`);
 const onePage = [CATALOG, pageTree(3), page(3, 4), show(4, 'Rent 500')];

 it('returns only the last version after one or more saves', () => {
  expect(extractPdfText(makePdf([onePage, [show(4, 'Rent 750')]])))
   .toEqual({ extracted: true, text: 'Rent 750' });
  expect(extractPdfText(makePdf([onePage, [show(4, 'Rent 750')], [show(4, 'Rent 900')]])))
   .toEqual({ extracted: true, text: 'Rent 900' });
 });

 it('does not return text that the last version removed', () => {
  const result = extractPdfText(makePdf([onePage, [content(4, 'BT ET')]]));
  expect(result).toMatchObject({ extracted: false, text: '' });
 });

 it('keeps the unchanged page beside the changed one', () => {
  const twoPages = [
   CATALOG, pageTree(3, 5), page(3, 4), show(4, 'Rent 500'), page(5, 6), show(6, 'Tax 20'),
  ];
  const result = extractPdfText(makePdf([twoPages, [show(4, 'Rent 750')]]));
  expect(result.extracted).toBe(true);
  expect(result.text.split('\n').sort()).toEqual(['Rent 750', 'Tax 20']);
 });

 it('returns the page text once when only the catalog was saved again', () => {
  expect(extractPdfText(makePdf([onePage, [CATALOG]])))
   .toEqual({ extracted: true, text: 'Rent 500' });
 });

 it('reads streams with different object numbers in file order, also with equal text', () => {
  const pdf = makePdf([[
   CATALOG, pageTree(3), page(3, 4, 5, 6),
   show(5, 'Rent 500'), show(4, 'Tax 20'), show(6, 'Rent 500'),
  ]]);
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'Rent 500\nTax 20\nRent 500' });
 });

 it('still reads a stream without an object number line', () => {
  const loose = streamBody('BT (Loose text) Tj ET', compressed);
  const pdf = makePdf([onePage, [show(4, 'Rent 750')]], `%PDF-1.4\n${loose}\n`);
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'Loose text\nRent 750' });
 });
});
