import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UploadError, UploadStore, parseUploadsConfig } from '../src/prime/uploads.js';

const EXCEL_TYPE = 'application/vnd.ms-excel';
const CSV = Buffer.from('city,visits\nZürich,12\nOslo,7\n', 'utf8');

describe('CSV files labelled with the Excel type', () => {
 let root: string;

 beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'csv-excel-type-'));
 });

 afterEach(() => {
  rmSync(root, { recursive: true, force: true });
 });

 function ingest(name: string, type: string, data = CSV, types?: string[]) {
  const store = new UploadStore(parseUploadsConfig({ root, ...(types ? { types } : {}) }));
  return store.ingest('local', { name, type, data });
 }

 async function refusal(upload: Promise<unknown>): Promise<UploadError> {
  const error = await upload.then(() => undefined, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(UploadError);
  return error as UploadError;
 }

 it.each(['metrics.csv', 'METRICS.CSV'])('stores %s as text/csv', async name => {
  const meta = await ingest(name, EXCEL_TYPE);
  expect(meta).toMatchObject({ name, type: 'text/csv', kind: 'document', bytes: CSV.length });
 });

 it.each(['book.xls', 'book.xlsx', 'notes.txt', 'metrics.csv.txt', 'metrics'])(
  'still refuses %s with the Excel type',
  async name => {
   const error = await refusal(ingest(name, EXCEL_TYPE));
   expect(error.status).toBe(415);
   expect(error.message).toBe('Unsupported upload type');
  },
 );

 it.each([
  ['a NUL byte', Buffer.from('city,visits\nOslo,\0\n'), 'Binary NUL byte refused in text upload'],
  ['an executable signature', Buffer.from('MZ,visits\nOslo,7\n'),
   'Executable binary signature refused'],
 ])('still refuses a .csv file with %s', async (_label, data, message) => {
  const error = await refusal(ingest('metrics.csv', EXCEL_TYPE, data));
  expect(error.status).toBe(415);
  expect(error.message).toBe(message);
 });

 it('still refuses the file when text/csv is not enabled', async () => {
  const error = await refusal(ingest('metrics.csv', EXCEL_TYPE, CSV, ['text/plain']));
  expect(error.status).toBe(415);
  expect(error.message).toBe('Upload type is not enabled in this Prime configuration');
 });

 it('still refuses a .csv file with another unsupported type', async () => {
  const error = await refusal(ingest('metrics.csv', 'application/x-msdownload'));
  expect(error.status).toBe(415);
  expect(error.message).toBe('Unsupported upload type');
 });

 it.each(['text/csv', ''])('still stores a .csv file declared as "%s"', async type => {
  const meta = await ingest('metrics.csv', type);
  expect(meta).toMatchObject({ type: 'text/csv', kind: 'document', bytes: CSV.length });
 });
});
