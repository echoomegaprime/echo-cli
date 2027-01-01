import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

const LF = 10, CR = 13, OTHER = 65;

function show(text: string): string {
 return `BT (${text}) Tj ET`;
}

function compress(text: string): Buffer {
 return deflateSync(Buffer.from(show(text), 'latin1'));
}

/** Lengthens the text until the last checksum byte of its compressed stream is the wanted one. */
function textEndingIn(lastByte: number, start: string): string {
 // Each added letter moves that byte by 97, so 256 lengths reach every value.
 for (let count = 0; count < 256; count++) {
  const text = start + 'a'.repeat(count);
  if (compress(text).at(-1) === lastByte) return text;
 }
 throw new Error(`no text compresses to a stream ending in byte ${lastByte}`);
}

function streamObject(id: number, data: Buffer, lineEnd: string, filter = true): string {
 const entries = `/Length ${data.length}${filter ? ' /Filter /FlateDecode' : ''}`;
 return `${id} 0 obj << ${entries} >>\nstream\n` +
  `${data.toString('latin1')}${lineEnd}endstream\nendobj\n`;
}

function makePdf(...objects: string[]): Buffer {
 return Buffer.from(`%PDF-1.4\n${objects.join('')}%%EOF\n`, 'latin1');
}

describe('PDF streams whose last data byte looks like a line end', () => {
 it.each([
  [CR, '\n'],
  [LF, '\n'],
  [OTHER, '\n'],
  [CR, '\r\n'],
  [LF, '\r\n'],
  [OTHER, '\r\n'],
 ])('reads compressed data ending in byte %i before line end %j', (lastByte, lineEnd) => {
  const text = textEndingIn(lastByte, 'Page text ');
  const pdf = makePdf(streamObject(1, compress(text), lineEnd));
  expect(extractPdfText(pdf)).toStrictEqual({ extracted: true, text });
 });

 it('keeps the first of two pages when its data ends in a carriage return', () => {
  const first = textEndingIn(CR, 'First page '), second = 'Second page';
  const pdf = makePdf(
   streamObject(1, compress(first), '\n'),
   streamObject(2, compress(second), '\n'),
  );
  expect(extractPdfText(pdf)).toStrictEqual({ extracted: true, text: `${first}\n${second}` });
 });

 it.each(['\n', '\r\n'])('reads an uncompressed stream before line end %j', lineEnd => {
  const pdf = makePdf(streamObject(1, Buffer.from(show('Plain text')), lineEnd, false));
  expect(extractPdfText(pdf)).toStrictEqual({ extracted: true, text: 'Plain text' });
 });

 it('reports damaged compressed data as not extracted', () => {
  const data = compress('Damaged text');
  data.fill(0, data.length - 4);
  const pdf = makePdf(streamObject(1, data, '\n'));
  expect(extractPdfText(pdf)).toMatchObject({ extracted: false, text: '' });
 });
});
