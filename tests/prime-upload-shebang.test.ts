import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UploadError, UploadStore, parseUploadsConfig } from '../src/prime/uploads.js';

const OWNER = 'local';
const SCRIPT = '#!/bin/sh\necho hello from a script\n';
const TEXT_FILES = [
 ['notes.txt', 'text/plain'],
 ['notes.md', 'text/markdown'],
 ['data.csv', 'text/csv'],
];

async function* singleBytes(data: Buffer): AsyncGenerator<Buffer> {
 for (let i = 0; i < data.length; i++) yield data.subarray(i, i + 1);
}

describe('text uploads that start with a shebang', () => {
 let root: string;
 let store: UploadStore;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'upload-shebang-'));
  store = new UploadStore(parseUploadsConfig({ root }));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 async function expectRefused(upload: Promise<unknown>, status: number): Promise<void> {
  const error = await upload.then(() => undefined, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(UploadError);
  expect((error as UploadError).status).toBe(status);
  expect(await store.list(OWNER)).toEqual([]);
 }

 describe.each(TEXT_FILES)('%s as %s', (name, type) => {
  it.each([SCRIPT, '#!/bin/sh\n', '#!'])('refuses %j', async text => {
   await expectRefused(store.ingest(OWNER, { name, type, data: Buffer.from(text) }), 415);
  });

  it.each([SCRIPT, '#!'])('refuses %j in chunks of one byte', async text => {
   const chunks = singleBytes(Buffer.from(text));
   await expectRefused(store.ingestStream(OWNER, { name, type, chunks }), 415);
  });

  it.each([
   '#',
   '# Heading\n\nSome text\n',
   '#hashtag!\n',
   '!# reversed\n',
   ' #!/bin/sh\n',
   `Save this as a script:\n\n${SCRIPT}`,
  ])('still stores %j', async text => {
   const data = Buffer.from(text);
   await store.ingest(OWNER, { name, type, data });
   await store.ingestStream(OWNER, { name, type, chunks: singleBytes(data) });
   const stored = await store.list(OWNER);
   expect(stored.map(meta => [meta.name, meta.bytes])).toEqual([
    [name, data.length],
    [name, data.length],
   ]);
  });
 });

 it.each([
  ['an executable signature', 'notes.txt', Buffer.from('MZ program'), 415],
  ['an archive signature', 'notes.txt', Buffer.from([0x1f, 0x8b, 0x08, 0x00]), 415],
  ['a script file extension', 'deploy.sh', Buffer.from('echo hello\n'), 415],
  ['a credential file name', '.env', Buffer.from('plain text\n'), 400],
  ['no content', 'notes.txt', Buffer.alloc(0), 400],
 ])('keeps the status for %s', async (_label, name, data, status) => {
  await expectRefused(store.ingest(OWNER, { name, type: 'text/plain', data }), status);
 });

 it('still registers inline script content as an artifact', async () => {
  const record = await store.registerArtifact(OWNER, {
   title: 'Start script',
   kind: 'code',
   type: 'text/plain',
   content: SCRIPT,
   provenance: { source: 'build' },
  });
  expect((await store.getArtifact(OWNER, record.id)).content).toBe(SCRIPT);
 });
});
