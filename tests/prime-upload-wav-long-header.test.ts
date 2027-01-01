import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UploadStore, parseUploadsConfig } from '../src/prime/uploads.js';

const BYTE_RATE = 16000; // mono 16-bit at 8000 Hz

/** One RIFF chunk; an odd body is followed by its padding byte. */
function chunk(id: string, body: Buffer, statedSize = body.length): Buffer {
 const header = Buffer.alloc(8);
 header.write(id, 0, 'ascii');
 header.writeUInt32LE(statedSize, 4);
 return Buffer.concat([header, body, Buffer.alloc(body.length % 2)]);
}

function wav(...chunks: Buffer[]): Buffer {
 return chunk('RIFF', Buffer.concat([Buffer.from('WAVE', 'ascii'), ...chunks]));
}

function fmt(): Buffer {
 const body = Buffer.alloc(16);
 body.writeUInt16LE(1, 0); // PCM
 body.writeUInt16LE(1, 2);
 body.writeUInt32LE(BYTE_RATE / 2, 4);
 body.writeUInt32LE(BYTE_RATE, 8);
 body.writeUInt16LE(2, 12);
 body.writeUInt16LE(16, 14);
 return chunk('fmt ', body);
}

function sound(seconds: number, statedSize?: number): Buffer {
 return chunk('data', Buffer.alloc(seconds * BYTE_RATE), statedSize);
}

const bext = chunk('bext', Buffer.alloc(602));

describe('duration of WAV uploads', () => {
 let root: string;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wav-long-header-'));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 async function store(data: Buffer) {
  const uploads = new UploadStore(parseUploadsConfig({ root }));
  const meta = await uploads.ingest('local', { name: 'take.wav', type: 'audio/wav', data });
  expect(meta).toMatchObject({ kind: 'audio', bytes: data.length });
  expect(await uploads.get('local', meta.id)).toEqual(meta);
  return meta;
 }

 it.each([
  ['a plain 44-byte header', wav(fmt(), sound(3)), 3],
  ['a bext chunk before the format chunk', wav(bext, fmt(), sound(2.5)), 2.5],
  ['a long LIST chunk before the sound data',
   wav(fmt(), chunk('LIST', Buffer.alloc(5000)), sound(2.5)), 2.5],
  ['odd-sized chunks before the sound data',
   wav(chunk('bext', Buffer.alloc(603)), fmt(), chunk('LIST', Buffer.alloc(701)), sound(2)), 2],
  ['a streamed data size after a long header', wav(bext, fmt(), sound(1.5, 0xffffffff)), 1.5],
  ['a data size beyond the end of the file',
   wav(fmt(), chunk('LIST', Buffer.alloc(20000)), sound(1, 2 * BYTE_RATE)), 1],
 ])('is derived with %s', async (_label, data, seconds) => {
  expect((await store(data)).duration).toBe(seconds);
 });

 it.each([
  ['no data chunk', wav(bext, fmt())],
  ['a chunk that runs past the end of the file',
   wav(fmt(), chunk('LIST', Buffer.alloc(700), 1000000), sound(1))],
 ])('is absent with %s', async (_label, data) => {
  expect(await store(data)).not.toHaveProperty('duration');
 });
});
