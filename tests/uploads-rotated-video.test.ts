import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UploadStore, parseUploadsConfig } from '../src/prime/uploads.js';

const ONE = 65536; // 1.0 as a 16.16 fixed-point number
const W = 0x40000000; // 1.0 as a 2.30 fixed-point number

// Matrices in file order: a, b, u, c, d, v, x, y, w
const UPRIGHT = [ONE, 0, 0, 0, ONE, 0, 0, 0, W];
const TURN_90 = [0, ONE, 0, -ONE, 0, 0, 1080 * ONE, 0, W];
const TURN_180 = [-ONE, 0, 0, 0, -ONE, 0, 1920 * ONE, 1080 * ONE, W];
const TURN_270 = [0, -ONE, 0, ONE, 0, 0, 0, 1920 * ONE, W];
const ZEROS = [0, 0, 0, 0, 0, 0, 0, 0, 0];

function box(type: string, ...parts: Buffer[]): Buffer {
 const body = Buffer.concat(parts);
 const header = Buffer.alloc(8);
 header.writeUInt32BE(8 + body.length, 0);
 header.write(type, 4, 'ascii');
 return Buffer.concat([header, body]);
}

function track(version: number, matrix: number[], width = 1920, height = 1080): Buffer {
 const matrixOff = version === 1 ? 52 : 40;
 const body = Buffer.alloc(matrixOff + 44);
 body[0] = version;
 matrix.forEach((value, i) => body.writeInt32BE(value, matrixOff + i * 4));
 body.writeUInt32BE(width * ONE, matrixOff + 36);
 body.writeUInt32BE(height * ONE, matrixOff + 40);
 return box('trak', box('tkhd', body));
}

/** A file with a duration of 2.5 seconds and the given tracks. */
function movie(...tracks: Buffer[]): Buffer {
 const mvhd = Buffer.alloc(100);
 mvhd.writeUInt32BE(1000, 12);
 mvhd.writeUInt32BE(2500, 16);
 const ftyp = box('ftyp', Buffer.from('isom\0\0\0\0isom', 'latin1'));
 return Buffer.concat([ftyp, box('moov', box('mvhd', mvhd), ...tracks)]);
}

describe('dimensions of rotated video uploads', () => {
 let root: string;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rotated-video-'));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 async function store(type: string, data: Buffer) {
  const uploads = new UploadStore(parseUploadsConfig({ root }));
  const name = type === 'video/quicktime' ? 'clip.mov' : 'clip.mp4';
  const meta = await uploads.ingest('local', { name, type, data });
  expect(await uploads.get('local', meta.id)).toEqual(meta);
  return meta;
 }

 describe.each(['video/mp4', 'video/quicktime'])('%s', type => {
  describe.each([0, 1])('track header version %i', version => {
   it.each([
    ['no rotation', UPRIGHT, 1920, 1080],
    ['90 degrees', TURN_90, 1080, 1920],
    ['180 degrees', TURN_180, 1920, 1080],
    ['270 degrees', TURN_270, 1080, 1920],
    ['a matrix of zeros', ZEROS, 1920, 1080],
   ])('%s', async (_label, matrix, width, height) => {
    const meta = await store(type, movie(track(version, matrix)));
    expect(meta).toMatchObject({ width, height, duration: 2.5 });
   });

   it('skips a sound track before the rotated video track', async () => {
    const sound = track(version, UPRIGHT, 0, 0);
    const meta = await store(type, movie(sound, track(version, TURN_90)));
    expect(meta).toMatchObject({ width: 1080, height: 1920, duration: 2.5 });
   });
  });
 });
});
