import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UploadStore, parseUploadsConfig, type UploadMeta } from '../src/prime/uploads.js';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function crc32(data: Buffer): number {
 let crc = 0xffffffff;
 for (const byte of data) {
  crc ^= byte;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
 }
 return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
 const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
 const length = Buffer.alloc(4);
 length.writeUInt32BE(data.length);
 const crc = Buffer.alloc(4);
 crc.writeUInt32BE(crc32(body));
 return Buffer.concat([length, body, crc]);
}

/** An RGBA picture with only transparent pixels. */
function png(width: number, height: number): Buffer {
 const header = Buffer.alloc(13);
 header.writeUInt32BE(width, 0);
 header.writeUInt32BE(height, 4);
 header[8] = 8;
 header[9] = 6;
 return Buffer.concat([
  SIGNATURE,
  pngChunk('IHDR', header),
  pngChunk('IDAT', deflateSync(Buffer.alloc(height * (1 + width * 4)))),
  pngChunk('IEND', Buffer.alloc(0)),
 ]);
}

/** Yields pieces of the given sizes and then the rest of the data. */
async function* pieces(data: Buffer, sizes: number[]): AsyncGenerator<Buffer> {
 let offset = 0;
 for (const size of sizes) {
  yield data.subarray(offset, offset + size);
  offset += size;
 }
 if (offset < data.length) yield data.subarray(offset);
}

describe('PNG upload in pieces', () => {
 const picture = png(5, 3);
 let root: string;
 let store: UploadStore;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'png-pieces-'));
  store = new UploadStore(parseUploadsConfig({ root }));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 function ingest(data: Buffer, sizes: number[]): Promise<UploadMeta> {
  const input = { name: 'picture.png', type: 'image/png', chunks: pieces(data, sizes) };
  return store.ingestStream('local', input);
 }

 async function expectStored(sizes: number[]): Promise<void> {
  expect(await ingest(picture, sizes)).toMatchObject({
   type: 'image/png',
   bytes: picture.length,
   sha256: createHash('sha256').update(picture).digest('hex'),
   width: 5,
   height: 3,
  });
  expect(await store.list('local')).toHaveLength(1);
 }

 async function expectRefused(data: Buffer, sizes: number[]): Promise<void> {
  await expect(ingest(data, sizes)).rejects.toMatchObject({ status: 415 });
  expect(await store.list('local')).toEqual([]);
 }

 it.each([1, 8, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25])(
  'stores a PNG whose first piece holds %i bytes', async size => {
   await expectStored([size]);
  },
 );

 it.each([[8, 8], [1, 16], [10, 9], [15, 8], [16, 7]])(
  'stores a PNG whose first two pieces hold %i and %i bytes', async (first, second) => {
   await expectStored([first, second]);
  },
 );

 it('stores a PNG that arrives byte by byte', async () => {
  await expectStored(Array.from(picture, () => 1));
 });

 it.each([8, 15, 16, 20, 23])('refuses a PNG that ends after %i bytes', async size => {
  await expectRefused(picture.subarray(0, size), []);
  await expectRefused(picture.subarray(0, size), [size - 4]);
 });

 it.each([
  ['plain bytes', Buffer.alloc(64, 0x61)],
  ['a PE signature', Buffer.concat([Buffer.from('MZ', 'ascii'), Buffer.alloc(62)])],
  ['an ELF signature', Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.alloc(60)])],
 ])('refuses %s declared as PNG for every split', async (_label, data) => {
  for (const size of [1, 3, 15, 16, 20, 23, 24, 64]) await expectRefused(data, [size]);
 });

 it('still checks another type as soon as 16 bytes have arrived', async () => {
  const chunks = (async function* () {
   yield Buffer.alloc(16, 0x61);
   throw new Error('read past the check');
  })();
  const input = { name: 'picture.gif', type: 'image/gif', chunks };
  await expect(store.ingestStream('local', input)).rejects.toMatchObject({ status: 415 });
 });
});
