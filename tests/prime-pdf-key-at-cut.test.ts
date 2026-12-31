import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TEXT_EXTRACT_CHAR_CAP, UploadStore, parseUploadsConfig } from '../src/prime/uploads.js';

const CAP = TEXT_EXTRACT_CHAR_CAP;
const BODY_MARK = 'Zz9';

/** One compressed stream per list of lines; extra objects go before the streams. */
function makePdf(streams: string[][], extra = ''): Buffer {
 const objects = streams.map((lines, index) => {
  const content = lines.map(line => `BT (${line}) Tj ET`).join('\n');
  const bytes = deflateSync(Buffer.from(content, 'latin1'));
  return `${index + 1} 0 obj << /Length ${bytes.length} /Filter /FlateDecode >>\n` +
   `stream\n${bytes.toString('latin1')}\r\nendstream\nendobj\n`;
 });
 return Buffer.from(`%PDF-1.4\n${extra}${objects.join('')}%%EOF\n`, 'latin1');
}

function keyLines(kind: string): string[] {
 const body = Array.from({ length: 40 }, () => BODY_MARK.repeat(20));
 return [`-----BEGIN ${kind}-----`, ...body, `-----END ${kind}-----`];
}

function filler(length: number): string {
 return 'Intro ' + 'a'.repeat(length - 6);
}

describe('private key blocks in long PDF text', () => {
 let root: string;
 let store: UploadStore;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pdf-key-cut-'));
  store = new UploadStore(parseUploadsConfig({ root }));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 async function extract(data: Buffer) {
  const meta = await store.ingest('local', { name: 'long.pdf', type: 'application/pdf', data });
  return store.extractForChat('local', meta.id);
 }

 const kinds = ['PRIVATE KEY', 'RSA PRIVATE KEY', 'PGP PRIVATE KEY BLOCK'];
 const cases = kinds.flatMap(kind => {
  const length = keyLines(kind).join('\n').length;
  return [
   { kind, place: 'body', cut: Math.floor(length / 2) },
   { kind, place: 'END line', cut: length - 10 },
  ];
 });

 it.each(cases)('hides a $kind when the cap falls in its $place', async ({ kind, cut }) => {
  const key = keyLines(kind);
  const before = filler(CAP - 1 - cut);
  const after = 'b'.repeat(70000);
  const full = [before, ...key, after].join('\n');
  expect(full.slice(0, CAP).endsWith(key.join('\n').slice(0, cut))).toBe(true);

  for (const pdf of [makePdf([[before, ...key, after]]), makePdf([[before], key, [after]])]) {
   const res = await extract(pdf);
   expect(res.extracted).toBe(true);
   expect(res.truncated).toBe(true);
   expect(res.text.length).toBeLessThanOrEqual(CAP);
   expect(res.text.startsWith(`${before}\n`)).toBe(true);
   expect(res.text.includes(BODY_MARK)).toBe(false);
  }
 });

 it('keeps the text after the key when all of it fits without the key', async () => {
  const before = filler(CAP - 1000);
  const res = await extract(makePdf([[before, ...keyLines('PRIVATE KEY'), 'After the key']]));
  expect(res.truncated).toBeUndefined();
  expect(res.text.startsWith(`${before}\n`)).toBe(true);
  expect(res.text.endsWith('\nAfter the key')).toBe(true);
  expect(res.text.includes(BODY_MARK)).toBe(false);
 });

 it.each(kinds)('hides a %s that goes on where reading stops', async kind => {
  const [begin, , end] = [keyLines(kind)[0], '', keyLines(kind).slice(-1)[0]];
  const part = BODY_MARK.repeat(400000);
  const res = await extract(makePdf([['Before the key', begin], [part], [part], [end]]));
  expect(res.extracted).toBe(true);
  expect(res.truncated).toBe(true);
  expect(res.text.startsWith('Before the key\n')).toBe(true);
  expect(res.text.includes(BODY_MARK)).toBe(false);
 });

 it('leaves long text that only mentions a BEGIN line unchanged', async () => {
  const lines = ['A key file starts with', keyLines('PRIVATE KEY')[0], 'c'.repeat(70000)];
  const res = await extract(makePdf([lines]));
  expect(res.truncated).toBe(true);
  expect(res.text).toBe(lines.join('\n').slice(0, CAP));
 });

 it('still returns the first text when a font past the cap is unreadable', async () => {
  const fonts = '8 0 obj << /Type /Font /Subtype /Type0 /Encoding /Identity-H >> endobj\n' +
   '9 0 obj << /Font << /F1 8 0 R >> >> endobj\n';
  const full = filler(70000);
  const res = await extract(makePdf([[full], ['x) Tj /F1 12 Tf (Hidden']], fonts));
  expect(res.extracted).toBe(true);
  expect(res.truncated).toBe(true);
  expect(res.text).toBe(full.slice(0, CAP));
 });

 it('hides a complete key block in a short PDF without marking it', async () => {
  const res = await extract(makePdf([['Before', ...keyLines('RSA PRIVATE KEY'), 'After']]));
  expect(res.truncated).toBeUndefined();
  expect(res.text).toMatch(/^Before\n[^\n]*\nAfter$/);
  expect(res.text.includes(BODY_MARK)).toBe(false);
 });
});
