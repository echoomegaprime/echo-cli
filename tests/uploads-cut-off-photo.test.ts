import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UploadStore, parseUploadsConfig, stripJpegExifGps } from '../src/prime/uploads.js';

const COORDINATES = Buffer.from('FAKE-GPS-COORDINATE-DATA', 'ascii'); // three 8-byte values
const LATITUDE = '37,46.494N';
const SOI = Buffer.from([0xff, 0xd8]);
// Start of scan, a few bytes of picture data and the end marker
const SCAN = Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0xab, 0xcd, 0xff, 0xd9]);
const SEGMENT_HEADER = 4;
const TIFF_START = SEGMENT_HEADER + 6; // after the marker, the length and "Exif\0\0"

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

/** An Exif block with orientation 6: first directory at 8, GPS directory at 40, values at 60. */
function exif(le: boolean, gps: boolean): Buffer {
 const tiff = Buffer.alloc(120);
 const w16 = (off: number, v: number) => {
  if (le) tiff.writeUInt16LE(v, off);
  else tiff.writeUInt16BE(v, off);
 };
 const w32 = (off: number, v: number) => {
  if (le) tiff.writeUInt32LE(v, off);
  else tiff.writeUInt32BE(v, off);
 };
 const entry = (off: number, tag: number, type: number, count: number) => {
  w16(off, tag);
  w16(off + 2, type);
  w32(off + 4, count);
 };
 tiff.write(le ? 'II' : 'MM', 0, 'ascii');
 w16(2, 42);
 w32(4, 8);
 w16(8, gps ? 2 : 1);
 entry(10, 0x0112, 3, 1);
 w16(18, 6);
 if (gps) {
  entry(22, 0x8825, 4, 1);
  w32(30, 40);
  w16(40, 1);
  entry(42, 0x0002, 5, 3);
  w32(50, 60);
  COORDINATES.copy(tiff, 60);
 }
 return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]));
}

function xmp(properties: string): Buffer {
 const xml = `<rdf:Description ${properties} photoshop:City="Example"/>`;
 return segment(0xe1, Buffer.from(`http://ns.adobe.com/xap/1.0/\0${xml}`, 'utf8'));
}

async function* pieces(data: Buffer, size: number): AsyncGenerator<Buffer> {
 for (let off = 0; off < data.length; off += size) yield data.subarray(off, off + size);
}

const BEFORE = Buffer.concat([SOI, frame()]);
const GPS_XMP = xmp(`exif:GPSLatitude="${LATITUDE}"`);
const CLEAN_XMP = xmp('exif:PixelXDimension="64"');

const CUT_WITH_GPS: [string, Buffer][] = [
 ...[true, false].flatMap(le => [
  ['inside the first directory', 20],
  ['before the GPS directory', 38],
  ['inside the GPS directory', 50],
  ['inside the coordinates', 70],
  ['after the coordinates', 100],
 ].map(([place, length]): [string, Buffer] => [
  `${le ? 'little' : 'big'}-endian Exif ${place}`,
  exif(le, true).subarray(0, TIFF_START + Number(length)),
 ])),
 ['XMP after its GPS properties', GPS_XMP.subarray(0, GPS_XMP.length - 5)],
 ['Exif after fill bytes', Buffer.concat([
  Buffer.from([0xff, 0xff]),
  exif(true, true).subarray(0, TIFF_START + 100),
 ])],
];

const UNCHANGED: [string, Buffer][] = [
 ['cut inside the frame header', Buffer.concat([SOI, exif(true, false), frame().subarray(0, 9)])],
 ['cut inside a comment', Buffer.concat([BEFORE, segment(0xfe, Buffer.alloc(40)).subarray(0, 20)])],
 ['cut inside the picture data', Buffer.concat([BEFORE, SCAN.subarray(0, 11)])],
 ['cut inside XMP without GPS', Buffer.concat([BEFORE, CLEAN_XMP.subarray(0, -5)])],
 ['cut inside Exif without GPS', Buffer.concat([
  BEFORE,
  exif(true, false).subarray(0, TIFF_START + 60),
 ])],
 ['cut before the APP1 length', Buffer.concat([BEFORE, Buffer.from([0xff, 0xe1, 0])])],
 ['complete', Buffer.concat([SOI, exif(false, false), CLEAN_XMP, frame(), SCAN])],
];

describe('photos that are cut off inside a segment', () => {
 let root: string;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cut-off-photo-'));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 /** Stores the photo whole and in small pieces and returns each record with its blob. */
 async function storeAll(data: Buffer) {
  const uploads = new UploadStore(parseUploadsConfig({ root }));
  const file = { name: 'photo.jpg', type: 'image/jpeg' };
  const metas = [await uploads.ingest('local', { ...file, data })];
  for (const size of [1, 7]) {
   metas.push(await uploads.ingestStream('local', { ...file, chunks: pieces(data, size) }));
  }
  return metas.map(meta => {
   const saved = readFileSync(join(root, 'local', meta.id, 'blob'));
   expect(meta.bytes).toBe(saved.length);
   expect(meta.sha256).toBe(createHash('sha256').update(saved).digest('hex'));
   return { meta, saved };
  });
 }

 it.each(CUT_WITH_GPS)('drops the unfinished segment: %s', async (_place, unfinished) => {
  const data = Buffer.concat([BEFORE, unfinished]);
  const result = stripJpegExifGps(data);
  expect(result.buffer.equals(BEFORE)).toBe(true);
  expect(result).toMatchObject({ stripped: true, width: 4032, height: 3024 });

  for (const { meta, saved } of await storeAll(data)) {
   expect(saved.equals(BEFORE)).toBe(true);
   expect(meta).toMatchObject({ exif_gps_stripped: true, width: 4032, height: 3024 });
  }
 });

 it.each(UNCHANGED)('keeps a photo without GPS data byte for byte: %s', async (_place, data) => {
  const result = stripJpegExifGps(data);
  expect(result.buffer.equals(data)).toBe(true);
  expect(result.stripped).toBe(false);

  for (const { meta, saved } of await storeAll(data)) {
   expect(saved.equals(data)).toBe(true);
   expect(meta.exif_gps_stripped).toBeUndefined();
  }
 });

 it('keeps the length of a complete photo and removes its coordinates', async () => {
  const data = Buffer.concat([SOI, exif(true, true), frame(), SCAN]);
  expect(data.includes(COORDINATES)).toBe(true);
  for (const { meta, saved } of await storeAll(data)) {
   expect(saved.length).toBe(data.length);
   expect(saved.includes(COORDINATES)).toBe(false);
   expect(meta).toMatchObject({ exif_gps_stripped: true, width: 3024, height: 4032 });
  }
 });
});
