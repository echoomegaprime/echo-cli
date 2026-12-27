import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UploadStore, extractPdfText, parseUploadsConfig } from '../src/prime/uploads.js';

const CAP = 65536;

function makePdf(...contents: string[]): Buffer {
 const objects = contents.map((content, index) => {
  const bytes = deflateSync(Buffer.from(content, 'latin1'));
  return `${index + 1} 0 obj << /Length ${bytes.length} /Filter /FlateDecode >>\n` +
   `stream\n${bytes.toString('latin1')}\nendstream\nendobj\n`;
 });
 return Buffer.from(`%PDF-1.4\n${objects.join('')}%%EOF\n`, 'latin1');
}

function show(text: string): string {
 return `BT (${text}) Tj ET`;
}

describe('PDF text extraction at the character cap', () => {
 let root: string;
 let store: UploadStore;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pdf-truncated-'));
  store = new UploadStore(parseUploadsConfig({ root }));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 async function extract(data: Buffer) {
  const meta = await store.ingest('local', { name: 'long.pdf', type: 'application/pdf', data });
  return store.extractForChat('local', meta.id);
 }

 it('marks a PDF whose single stream exceeds the cap', async () => {
  const full = 'Start ' + 'A'.repeat(70000);
  const res = await extract(makePdf(show(full)));
  expect(res.extracted).toBe(true);
  expect(res.truncated).toBe(true);
  expect(res.text).toBe(full.slice(0, CAP));
 });

 it('marks a PDF whose first stream fills the cap exactly before more text', async () => {
  const full = 'A'.repeat(CAP);
  const res = await extract(makePdf(show(full), show('Left out')));
  expect(res.extracted).toBe(true);
  expect(res.truncated).toBe(true);
  expect(res.text).toBe(full);
 });

 it('marks a PDF whose lines pass the cap across streams', async () => {
  const first = 'A'.repeat(40000), second = 'B'.repeat(40000);
  const res = await extract(makePdf(show(first), show(second)));
  expect(res.truncated).toBe(true);
  expect(res.text).toBe(`${first}\n${second}`.slice(0, CAP));
 });

 it('does not mark text of exactly the cap with no visible text after it', async () => {
  const full = 'A'.repeat(CAP);
  for (const pdf of [makePdf(show(full)), makePdf(show(full), 'BT 12 Tf ET', show('\x01'))]) {
   expect(extractPdfText(pdf)).toEqual({ extracted: true, text: full });
   const res = await extract(pdf);
   expect(res.truncated).toBeUndefined();
   expect(res.text).toBe(full);
  }
 });

 it('does not count removed control characters towards the cap', async () => {
  const pdf = makePdf(show('Start' + '\x01'.repeat(70000)), show('End'));
  const res = await extract(pdf);
  expect(res.truncated).toBeUndefined();
  expect(res.text).toBe('Start\nEnd');
 });

 it('keeps cut text redacted and within the cap when redaction lengthens it', async () => {
  const res = await extract(makePdf(show('password=x ' + 'A'.repeat(70000))));
  expect(res.truncated).toBe(true);
  expect(res.text.startsWith('password=[REDACTED] A')).toBe(true);
  expect(res.text.length).toBe(CAP);
 });
});
