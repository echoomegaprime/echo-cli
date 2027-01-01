import { describe, expect, it } from 'vitest';
import { sanitizeJpegApp1Payload, stripJpegExifGps } from '../src/prime/uploads.js';

const GUID = '0123456789ABCDEF0123456789ABCDEF';
const LATITUDE = '37,46.494N';
const LONGITUDE = '122,25.164W';
const GPS_ATTRIBUTES =
 `<rdf:Description exif:GPSLatitude="${LATITUDE}" exif:GPSLongitude="${LONGITUDE}"/>`;
const GPS_ELEMENTS =
 `<rdf:Description><exif:GPSLatitude>${LATITUDE}</exif:GPSLatitude>` +
 `<exif:GPSLongitude>${LONGITUDE}</exif:GPSLongitude></rdf:Description>`;
const NO_GPS = '<rdf:Description photoshop:City="Zürich" exif:PixelXDimension="64"/>';
const GPS_FORMS = [
 ['attributes', GPS_ATTRIBUTES],
 ['elements', GPS_ELEMENTS],
];

function standardXmp(xml: string): Buffer {
 return Buffer.from(`http://ns.adobe.com/xap/1.0/\0${xml}`, 'utf8');
}

function extendedXmp(xml: string, offset = 0): Buffer {
 const body = Buffer.from(xml, 'utf8');
 const sizes = Buffer.alloc(8);
 sizes.writeUInt32BE(offset + body.length, 0);
 sizes.writeUInt32BE(offset, 4);
 const header = Buffer.from('http://ns.adobe.com/xmp/extension/\0', 'ascii');
 return Buffer.concat([header, Buffer.from(GUID, 'ascii'), sizes, body]);
}

function segment(marker: number, payload: Buffer): Buffer {
 const head = Buffer.from([0xff, marker, 0, 0]);
 head.writeUInt16BE(payload.length + 2, 2);
 return Buffer.concat([head, payload]);
}

/** A 64 x 48 JPEG with one APP1 segment for each payload. */
function jpegWith(...app1Payloads: Buffer[]): Buffer {
 return Buffer.concat([
  Buffer.from([0xff, 0xd8]),
  ...app1Payloads.map(payload => segment(0xe1, payload)),
  segment(0xc0, Buffer.from([8, 0, 48, 0, 64, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0])),
  segment(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
  Buffer.from([0xab, 0xcd, 0xef, 0x12, 0xff, 0xd9]),
 ]);
}

describe('GPS properties in extended XMP segments', () => {
 it.each(GPS_FORMS)('drops an extended XMP payload with GPS %s', (_form, xml) => {
  for (const offset of [0, 65400]) {
   const result = sanitizeJpegApp1Payload(extendedXmp(xml, offset));
   expect(result.payload).toBeNull();
   expect(result.stripped).toBe(true);
  }
 });

 it.each(GPS_FORMS)('removes only the segment with GPS %s from a JPEG', (_form, xml) => {
  const standard = standardXmp(NO_GPS);
  const clean = extendedXmp(NO_GPS);
  const result = stripJpegExifGps(jpegWith(standard, extendedXmp(xml, 100), clean));
  expect(result.stripped).toBe(true);
  expect(result.buffer.equals(jpegWith(standard, clean))).toBe(true);
  expect([result.width, result.height]).toEqual([64, 48]);
  const text = result.buffer.toString('latin1');
  for (const secret of ['GPSLatitude', 'GPSLongitude', LATITUDE, LONGITUDE]) {
   expect(text).not.toContain(secret);
  }
 });

 it.each([
  ['extended', extendedXmp(NO_GPS)],
  ['standard', standardXmp(NO_GPS)],
 ])('keeps %s XMP without GPS byte for byte', (_kind, payload) => {
  const kept = sanitizeJpegApp1Payload(payload);
  expect(kept.payload?.equals(payload)).toBe(true);
  expect(kept.stripped).toBe(false);

  const jpeg = jpegWith(payload);
  const result = stripJpegExifGps(jpeg);
  expect(result.buffer.equals(jpeg)).toBe(true);
  expect(result.stripped).toBe(false);
 });

 it.each(GPS_FORMS)('removes standard XMP with GPS %s and keeps clean extended XMP', (_form, xml) => {
  const clean = extendedXmp(NO_GPS);
  const result = stripJpegExifGps(jpegWith(standardXmp(xml), clean));
  expect(result.stripped).toBe(true);
  expect(result.buffer.equals(jpegWith(clean))).toBe(true);
 });
});
