import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioMcp } from '../src/prime/stdio.js';
import { object, unwrap, type Json } from '../src/prime/hub.js';

// The bridge gets a clean environment. Where memory addresses are limited, node only starts
// with the switch this run was given.
const WASM_SWITCH = (process.env.NODE_OPTIONS ?? '').split(' ')
  .filter((option) => option === '--disable-wasm-trap-handler');
const BRIDGE = fileURLToPath(new URL('../src/bridge/sdk-stdio.ts', import.meta.url));
const REPO = fileURLToPath(new URL('..', import.meta.url));
const fakeKey = 'sample-' + 'q'.repeat(12);
const heldValue = 'sample-' + 'z'.repeat(12);
const otherHeldValue = 'sample-' + 'y'.repeat(12);
const MESSAGE = 'The monthly quota is used up';
const ERROR = { code: 'quota_exceeded', message: MESSAGE };

let server: Server;
let connection: StdioMcp;
let keyDir: string;

beforeAll(async () => {
  // The gate answers with the HTTP status and the reply that the test put in the params.
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const request = object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      const params = object(request.params);
      res.writeHead(Number(params.http), { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(params.reply));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  keyDir = mkdtempSync(join(tmpdir(), 'sdk-bridge-error-object-'));
  const keyFile = join(keyDir, 'bridge.env');
  writeFileSync(keyFile, `ECHO_PRIME_SDK_KEY=${fakeKey}\n`);
  connection = await StdioMcp.connect({
    command: process.execPath,
    args: [...WASM_SWITCH, '--import', 'tsx', BRIDGE],
    cwd: REPO,
    env: {
      ECHO_GATE_URL: `http://127.0.0.1:${port}/sdk/invoke`,
      ECHO_PRIME_SDK_KEY_FILE: keyFile,
    },
  }, 15000);
}, 30000);

afterAll(async () => {
  connection?.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (keyDir) rmSync(keyDir, { recursive: true, force: true });
});

/** The error text the user gets for a gate reply; no held credential may be anywhere in the output. */
async function refusal(http: number, reply: Json): Promise<string> {
  const raw = await connection.call('sdk_invoke', {
    capability: 'echo.test.refused', params: { http, reply },
  });
  expect(JSON.stringify(raw)).not.toContain(heldValue);
  expect(JSON.stringify(raw)).not.toContain(otherHeldValue);
  try { unwrap(raw); } catch (error) { return error instanceof Error ? error.message : ''; }
  throw new Error('The bridge reported a failed reply as a success');
}

function capabilityReply(statusCode: number, body: Json): Json {
  return { status: 'ok', result: { status_code: statusCode, body } };
}

/** The four places a failure is reported, each with its generic text. */
const PLACES: [string, string, (fields: Json) => Promise<string>][] = [
  ['a capability body with ok false', 'SDK capability reported failure',
    (fields) => refusal(200, capabilityReply(200, { ok: false, ...fields }))],
  ['a capability result with a failing status code', 'SDK capability HTTP 422',
    (fields) => refusal(200, capabilityReply(422, fields))],
  ['a gate reply with a failing HTTP status', 'SDK gate HTTP 400',
    (fields) => refusal(400, fields)],
  ['a gate reply with ok false at the top level', 'SDK gate reported failure',
    (fields) => refusal(200, { ok: false, ...fields })],
];

describe('sdk bridge error objects', () => {
  it.each(PLACES)('shows the message of the error object in %s', async (_place, _generic, fail) => {
    expect(await fail({ error: ERROR })).toBe(MESSAGE);
  }, 20000);

  it.each(PLACES)('keeps the generic text without a reason in %s', async (_place, generic, fail) => {
    expect(await fail({})).toBe(generic);
    expect(await fail({ error: {} })).toBe(generic);
    expect(await fail({ error: { message: 7 } })).toBe(generic);
  }, 20000);

  it.each(PLACES)('never shows a held credential in %s', async (_place, _generic, fail) => {
    expect(await fail({ error: { ...ERROR, api_key: heldValue } })).toBe(MESSAGE);
    const error = {
      message: `Refused ${heldValue} and ${otherHeldValue}`,
      'x-echo-api-key': heldValue,
      authorization: `Bearer ${otherHeldValue}`,
    };
    expect(await fail({ error })).toBe('Refused [REDACTED] and [REDACTED]');
  }, 20000);

  it('shows the detail next to the message of the error object', async () => {
    expect(await refusal(400, { error: ERROR, detail: 'It resets on Monday' }))
      .toBe(`${MESSAGE}; It resets on Monday`);
    expect(await refusal(400, { error: ERROR, detail: { region: 'test-region' } }))
      .toBe(`${MESSAGE}; {"region":"test-region"}`);
    expect(await refusal(400, { error: ERROR, detail: MESSAGE })).toBe(MESSAGE);
    expect(await refusal(400, { error: ERROR, detail: null })).toBe(MESSAGE);
    expect(await refusal(400, { error: { code: 'quota_exceeded' }, detail: 'It resets on Monday' }))
      .toBe('It resets on Monday');
  }, 20000);

  it('keeps the text within 600 characters and still shows both parts', async () => {
    const error = { message: 'm'.repeat(700) };
    expect(await refusal(400, { error })).toBe('m'.repeat(600));
    expect(await refusal(400, { error, detail: 'short' })).toBe('m'.repeat(593) + '; short');
    expect(await refusal(400, { error, detail: 'd'.repeat(700) }))
      .toBe('m'.repeat(298) + '; ' + 'd'.repeat(300));
  }, 20000);

  it('leaves a text error as it was', async () => {
    expect(await refusal(400, { error: 'plain refusal', detail: 'not shown' })).toBe('plain refusal');
  }, 20000);
});
