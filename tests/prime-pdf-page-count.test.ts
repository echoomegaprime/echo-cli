import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UploadStore, parseUploadsConfig } from '../src/prime/uploads.js';

const CHUNK = 1048576;
const PAGE = '<< /Type /Page /Parent 2 0 R >>';
const TREE = '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>';

function object(id: number, body: string): string {
 return `${id} 0 obj\n${body}\nendobj\n`;
}

/** Without a level the object stream is stored without a filter. */
function objectStream(id: number, bodies: string[], level?: number): string {
 let offset = 0;
 const header = bodies.map((body, index) => {
  const pair = `${id * 100 + index} ${offset} `;
  offset += body.length + 1;
  return pair;
 }).join('');
 const plain = Buffer.from(header + bodies.join(' '), 'latin1');
 const bytes = level === undefined ? plain : deflateSync(plain, { level });
 const filter = level === undefined ? '' : ' /Filter /FlateDecode';
 return object(id, `<< /Type /ObjStm /N ${bodies.length} /First ${header.length}` +
  ` /Length ${bytes.length}${filter} >>\nstream\n${bytes.toString('latin1')}\nendstream`);
}

function pdf(...objects: string[]): Buffer {
 return Buffer.from(`%PDF-1.5\n${objects.join('')}%%EOF\n`, 'latin1');
}

describe('PDF page count of an upload', () => {
 let root: string;
 let store: UploadStore;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pdf-page-count-'));
  store = new UploadStore(parseUploadsConfig({ root }));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 async function count(data: Buffer): Promise<number | undefined> {
  const input = { name: 'pages.pdf', type: 'application/pdf', data };
  const meta = await store.ingest('local', input);
  expect(meta.bytes).toBe(data.length);
  expect(readFileSync(join(root, 'local', meta.id, 'blob')).equals(data)).toBe(true);
  return meta.pages;
 }

 it('counts the pages of one compressed object stream without the page tree node', async () => {
  expect(await count(pdf(objectStream(9, [TREE, PAGE, PAGE, PAGE], 6)))).toBe(3);
 });

 it('adds plain pages and the pages of several compressed object streams', async () => {
  const data = pdf(object(3, PAGE), objectStream(8, [PAGE, PAGE], 6), objectStream(9, [PAGE], 6));
  expect(await count(data)).toBe(4);
 });

 it.each(['/Obj', 'stream\n', 'endstr'])('counts across a chunk border after %j', async marker => {
  const packed = objectStream(9, [TREE, PAGE, PAGE, PAGE], 6);
  const split = packed.indexOf(marker) + marker.length;
  const start = '%PDF-1.5\n%';
  const padding = 'x'.repeat(CHUNK - start.length - 1 - split);
  expect(await count(Buffer.from(`${start}${padding}\n${packed}`, 'latin1'))).toBe(3);
 });

 it('counts when the data arrives in many small chunks', async () => {
  const data = pdf(
   object(3, PAGE), objectStream(8, [TREE, PAGE, PAGE], 6), objectStream(9, [PAGE], 6),
  );
  const chunks = (async function* () {
   for (let offset = 0; offset < data.length; offset += 20) {
    yield data.subarray(offset, offset + 20);
   }
  })();
  const input = { name: 'pages.pdf', type: 'application/pdf', chunks };
  expect((await store.ingestStream('local', input)).pages).toBe(4);
 });

 it('counts pages once when the object stream leaves them readable', async () => {
  expect(await count(pdf(objectStream(9, [TREE, PAGE, PAGE])))).toBe(2);
  // Level 0 wraps the text in a Flate stream without compressing it.
  expect(await count(pdf(objectStream(9, [TREE, PAGE, PAGE], 0)))).toBe(2);
 });

 it('counts pages when the compressed data ends in a carriage return', async () => {
  const packed = Array.from({ length: 256 }, (_, index) => {
   const padded = `<< /Type /Page /Pad /${'A'.repeat(index + 1)} >>`;
   return objectStream(9, [PAGE, padded], 6);
  }).find(text => text.includes('\r\nendstream'));
  expect(packed).toBeDefined();
  expect(await count(pdf(packed!))).toBe(2);
 });

 it('keeps the count of a PDF with only plain pages', async () => {
  expect(await count(pdf(object(2, TREE), object(3, PAGE), object(4, PAGE)))).toBe(2);
 });

 it('still counts the readable pages next to a broken object stream', async () => {
  const broken = object(7, '<< /Type /ObjStm /N 1 /First 4 /Length 4 /Filter /FlateDecode >>\n' +
   'stream\nnope\nendstream');
  const data = pdf(object(3, PAGE), broken, objectStream(9, [PAGE, PAGE], 6));
  expect(await count(data)).toBe(3);
 });

 it('falls back to one page when no page dictionary is found', async () => {
  expect(await count(pdf(object(1, '<< /Type /Catalog >>')))).toBe(1);
  expect(await count(pdf(objectStream(9, [TREE], 6)))).toBe(1);
 });
});
