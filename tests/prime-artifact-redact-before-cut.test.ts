import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UploadStore, parseUploadsConfig } from '../src/prime/uploads.js';

const MARKER = '[REDACTED PRIVATE KEY]';
const [begin, end] = ['BEGIN', 'END'].map(word => `-----${word} RSA PRIVATE KEY-----`);
/** Longer than both limits. */
const KEY = [begin, ...Array.from({ length: 80 }, () => 'Zz9'.repeat(20)), end].join('\n');

describe.each([
 { field: 'prompt', limit: 4000 },
 { field: 'summary', limit: 1000 },
])('artifact $field at its length limit', ({ field, limit }) => {
 let root: string;
 let store: UploadStore;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'artifact-cut-'));
  store = new UploadStore(parseUploadsConfig({ root }));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 /** The returned record, the one read back and the listed one must all hold the expected text. */
 async function expectStored(text: string, expected: string) {
  const input = field === 'prompt'
   ? { provenance: { source: 'library', prompt: text } }
   : { summary: text, provenance: { source: 'library' } };
  const made = await store.registerArtifact('local', {
   title: 'Note', kind: 'document', content: 'sample', ...input,
  });
  const read = await store.getArtifact('local', made.id);
  const records = [made, read, ...await store.listArtifacts('local')];
  const values = records.map(record =>
   field === 'prompt' ? record.provenance.prompt : record.summary);
  expect(values).toEqual([expected, expected, expected]);
 }

 it.each([
  { place: 'near the start', before: 'Before' },
  { place: 'near the limit', before: 'a'.repeat(limit - 100) },
 ])('hides a long key block $place and keeps the text after it', async ({ before }) => {
  await expectStored(`${before}\n${KEY}\nAfter the key`, `${before}\n${MARKER}\nAfter the key`);
 });

 it('hides every word of a quoted password that crosses the limit', async () => {
  const before = 'a'.repeat(limit - 30);
  const quoted = (value: string) => `${before}\npassword: "${value}"`;
  const words = ['violet', 'harbor', 'lantern', 'meadow'].join(' ');
  await expectStored(quoted(words), quoted('[REDACTED]'));
 });

 it('cuts the redacted text to the limit', async () => {
  const after = 'word '.repeat(2000).trim();
  await expectStored(`${KEY}\n${after}`, `${MARKER}\n${after}`.slice(0, limit));
 });

 it('cuts long ordinary text to exactly the limit', async () => {
  const text = 'b'.repeat(limit + 1);
  await expectStored(text, text.slice(0, limit));
 });

 it('stores short ordinary text without the spaces at both ends', async () => {
  await expectStored('  A short note  ', 'A short note');
 });
});
