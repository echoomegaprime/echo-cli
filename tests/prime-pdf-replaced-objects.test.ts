import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

function object(id: number, body: string): string {
 return `${id} 0 obj ${body}\nendobj\n`;
}

function stream(id: number, content: string, compressed = false): string {
 const plain = Buffer.from(content, 'latin1');
 const bytes = compressed ? deflateSync(plain) : plain;
 const filter = compressed ? ' /Filter /FlateDecode' : '';
 const data = bytes.toString('latin1');
 return object(id, `<< /Length ${bytes.length}${filter} >>\nstream\n${data}\nendstream`);
}

/** An uncompressed object stream that holds one object. */
function objectStream(id: number, held: number, body: string): string {
 const header = `${held} 0 `;
 const dictionary = `<< /Type /ObjStm /N 1 /First ${header.length} ` +
  `/Length ${header.length + body.length} >>`;
 return object(id, `${dictionary}\nstream\n${header}${body}\nendstream`);
}

function show(text: string): string {
 return `BT (${text}) Tj ET`;
}

function read(...objects: string[]) {
 return extractPdfText(Buffer.from(`%PDF-1.5\n${objects.join('')}%%EOF\n`, 'latin1'));
}

describe.each([false, true])('PDF objects defined again later (compressed %s)', compressed => {
 const text = (id: number, words: string) => stream(id, show(words), compressed);

 it('returns only the text of the last of two definitions', () => {
  expect(read(text(4, 'Old price 100'), text(4, 'New price 200')))
   .toEqual({ extracted: true, text: 'New price 200' });
 });

 it('returns only the text of the last of three definitions', () => {
  expect(read(text(4, 'First'), text(4, 'Second'), text(4, 'Third')))
   .toEqual({ extracted: true, text: 'Third' });
 });

 it.each([
  ['a stream without text', stream(4, 'q Q', compressed)],
  ['an empty stream', stream(4, '', compressed)],
  ['an object without a stream', object(4, 'null')],
  ['an object in an object stream', objectStream(9, 4, 'null')],
 ])('drops replaced text when the last definition is %s', (_name, last) => {
  expect(read(text(4, 'Removed'), text(5, 'Kept'), last))
   .toEqual({ extracted: true, text: 'Kept' });
  expect(read(text(4, 'Removed'), last)).toMatchObject({ extracted: false, text: '' });
 });

 it('keeps a stream that replaces an object in an earlier object stream', () => {
  expect(read(objectStream(9, 4, 'null'), text(4, 'Current')))
   .toEqual({ extracted: true, text: 'Current' });
 });

 it('uses a font that replaces the one in an earlier object stream', () => {
  const page = '<< /Type /Page /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>';
  const unreadable = '<< /Type /Font /Subtype /Type0 /Encoding /Identity-H >>';
  const content = stream(4, 'BT /F1 12 Tf (Hello) Tj ET', compressed);
  const font = object(5, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  expect(read(object(3, page), objectStream(9, 5, unreadable), content, font))
   .toEqual({ extracted: true, text: 'Hello' });
 });

 it('keeps objects with different numbers in file order', () => {
  expect(read(text(4, 'Four'), text(14, 'Fourteen')))
   .toEqual({ extracted: true, text: 'Four\nFourteen' });
  expect(read(text(14, 'Fourteen'), text(4, 'Four')))
   .toEqual({ extracted: true, text: 'Fourteen\nFour' });
 });

 it('still reads a stream without a recognisable object number', () => {
  const unowned = text(4, 'Unowned').replace('4 0 obj', '');
  expect(read(unowned, text(4, 'Old'), text(4, 'New')))
   .toEqual({ extracted: true, text: 'Unowned\nNew' });
 });
});
