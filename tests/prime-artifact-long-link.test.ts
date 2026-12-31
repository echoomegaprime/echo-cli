import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UploadError, UploadStore, parseUploadsConfig } from '../src/prime/uploads.js';

const LIMIT = 600;
const STARTS = ['http://media.example/', 'https://media.example/clip?part=', '/media/clip?part='];

describe('artifact link length', () => {
 let root: string;
 let store: UploadStore;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'artifact-link-'));
  store = new UploadStore(parseUploadsConfig({ root }));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 const register = (link: string) => store.registerArtifact('local', {
  title: 'Clip', kind: 'video', external_url: link, provenance: { source: 'library' },
 });

 /** The returned record, the one read back and the listed one must all hold the expected link. */
 async function expectStored(link: string, expected: string) {
  const made = await register(link);
  const read = await store.getArtifact('local', made.id);
  const records = [made, read, ...await store.listArtifacts('local')];
  expect(records.map(record => record.external_url)).toEqual([expected, expected, expected]);
 }

 it.each(STARTS)('refuses a link from %s that is one character too long', async start => {
  const error = await register(start.padEnd(LIMIT + 1, 'a')).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(UploadError);
  expect(error).toMatchObject({ status: 400 });
  expect(await store.listArtifacts('local')).toEqual([]);
 });

 it.each(STARTS)('stores a link from %s of exactly the limit unchanged', async start => {
  const link = start.padEnd(LIMIT, 'a');
  await expectStored(link, link);
 });

 it('does not count the spaces around a link', async () => {
  const link = STARTS[1].padEnd(LIMIT, 'a');
  await expectStored(`  ${link}  `, link);
 });

 it('hides the value of an access token in a link', async () => {
  const link = (value: string) => `https://media.example/clip?access_token=${value}`;
  await expectStored(link(['violet', 'harbor'].join('-')), link('[REDACTED]'));
 });
});
