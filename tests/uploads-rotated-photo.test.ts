import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UploadStore, parseUploadsConfig } from '../src/prime/uploads.js';

const COORDINATES = Buffer.from('FAKE-GPS-COORDINATE-DATA', 'ascii'); // three 8-byte values
const SOI = Buffer.from([0xff, 0xd8]);
// Start of scan, a few bytes of picture data and the end marker
const SCAN = Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0xab, 0xcd, 0xff, 0xd9]);

function segment(marker: number, payload: Buffer): Buffer {
 const header = Buffer.from([0xff, marker, 0, 0]);
 header.writeUInt16BE(payload.length + 2, 2);
 return Buffer.concat([header, payload]);
}

/** A frame header of 4032 by 3024. */
function frame(): Buffer {
 const payload = Buffer.from([8, 0, 0, 0, 0, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
 payload.writeUInt16BE(3024, 1);
 payload.writeUInt16BE(4032, 3);
 return segment(0xc0, payload);
}

interface ExifOptions { gps?: boolean; thumbnail?: number }

/** An Exif block: first directory at 8, GPS directory at 40, thumbnail directory at 84. */
function exif(le: boolean, orientation: number, options: ExifOptions = {}): Buffer {
 const tiff = Buffer.alloc(102);
 const w16 = (off: number, v: number) => (le ? tiff.writeUInt16LE(v, off) : tiff.writeUInt16BE(v, off));
 const w32 = (off: number, v: number) => (le ? tiff.writeUInt32LE(v, off) : tiff.writeUInt32BE(v, off));
 const entry = (off: number, tag: number, type: number, count: number) => {
  w16(off, tag);
  w16(off + 2, type);
  w32(off + 4, count);
 };
 tiff.write(le ? 'II' : 'MM', 0, 'ascii');
 w16(2, 42);
 w32(4, 8);
 w16(8, options.gps ? 2 : 1);
 entry(10, 0x0112, 3, 1);
 w16(18, orientation);
 if (options.gps) {
  entry(22, 0x8825, 4, 1);
  w32(30, 40);
  w16(40, 1);
  entry(42, 0x0002, 5, 3);
  w32(50, 60);
  COORDINATES.copy(tiff, 60);
 }
 if (options.thumbnail !== undefined) {
  w32(options.gps ? 34 : 22, 84);
  w16(84, 1);
  entry(86, 0x0112, 3, 1);
  w16(94, options.thumbnail);
 }
 return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]));
}

function photo(...segments: Buffer[]): Buffer {
 return Buffer.concat([SOI, ...segments, SCAN]);
}

describe('dimensions of rotated photo uploads', () => {
 let root: string;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rotated-photo-'));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 async function store(data: Buffer) {
  const uploads = new UploadStore(parseUploadsConfig({ root }));
  const meta = await uploads.ingest('local', { name: 'photo.jpg', type: 'image/jpeg', data });
  expect(await uploads.get('local', meta.id)).toEqual(meta);
  const saved = readFileSync(join(root, 'local', meta.id, 'blob'));
  expect(meta.bytes).toBe(saved.length);
  expect(meta.sha256).toBe(createHash('sha256').update(saved).digest('hex'));
  return { meta, saved };
 }

 async function storeUnchanged(data: Buffer) {
  const { meta, saved } = await store(data);
  expect(saved.equals(data)).toBe(true);
  expect(meta.exif_gps_stripped).toBeUndefined();
  return meta;
 }

 describe.each([
  ['little-endian', true],
  ['big-endian', false],
 ])('%s', (_label, le) => {
  it.each([
   [1, 4032, 3024],
   [2, 4032, 3024],
   [3, 4032, 3024],
   [4, 4032, 3024],
   [5, 3024, 4032],
   [6, 3024, 4032],
   [7, 3024, 4032],
   [8, 3024, 4032],
  ])('orientation %i is saved as %i by %i', async (orientation, width, height) => {
   const meta = await storeUnchanged(photo(exif(le, orientation), frame()));
   expect(meta).toMatchObject({ width, height });

   const data = photo(exif(le, orientation, { gps: true }), frame());
   expect(data.includes(COORDINATES)).toBe(true);
   const located = await store(data);
   expect(located.meta).toMatchObject({ width, height, exif_gps_stripped: true });
   expect(located.saved.includes(COORDINATES)).toBe(false);
  });

  it('ignores the orientation of the embedded thumbnail', async () => {
   const upright = await storeUnchanged(photo(exif(le, 1, { thumbnail: 6 }), frame()));
   expect(upright).toMatchObject({ width: 4032, height: 3024 });
   const turned = await storeUnchanged(photo(exif(le, 6, { thumbnail: 1 }), frame()));
   expect(turned).toMatchObject({ width: 3024, height: 4032 });
  });

  it('reads an Exif block that follows the frame header', async () => {
   const meta = await storeUnchanged(photo(frame(), exif(le, 6)));
   expect(meta).toMatchObject({ width: 3024, height: 4032 });
  });
 });

 it('keeps the frame size without an Exif block', async () => {
  const meta = await storeUnchanged(photo(frame()));
  expect(meta).toMatchObject({ width: 4032, height: 3024 });
 });

 it('keeps fill bytes before the Exif marker', async () => {
  const meta = await storeUnchanged(photo(Buffer.from([0xff, 0xff]), exif(true, 6), frame()));
  expect(meta).toMatchObject({ width: 3024, height: 4032 });
 });
});
