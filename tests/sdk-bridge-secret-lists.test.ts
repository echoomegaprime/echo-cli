import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioMcp } from '../src/prime/stdio.js';
import { sdkBroker } from '../src/prime/sdk.js';
import { object, unwrap, type Json } from '../src/prime/hub.js';

// The bridge gets a clean environment. Where memory addresses are limited, node only starts
// with the switch this run was given.
const WASM_SWITCH = (process.env.NODE_OPTIONS ?? '').split(' ')
  .filter((option) => option === '--disable-wasm-trap-handler');
const BRIDGE = fileURLToPath(new URL('../src/bridge/sdk-stdio.ts', import.meta.url));
const REPO = fileURLToPath(new URL('..', import.meta.url));
const fakeKey = 'sample-' + 'q'.repeat(12);
// No known token shape: only the field name tells that these are credentials.
const first = 'plain held value';
const second = 'other held value';
const MASK = '[REDACTED]';
const NAMES = [
  'password', 'db_password', 'passphrase', 'secret', 'client_secret', 'secret_key',
  'secretAccessKey', 'private_key', 'accessToken', 'refresh_token',
  'openai_api_key', 'Proxy-Authorization',
];

let server: Server;
let connection: StdioMcp;
let broker: Awaited<ReturnType<typeof sdkBroker>>;
let keyDir: string;

beforeAll(async () => {
  // The gate answers with the body that the test put in the params.
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const request = object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      const body = object(request.params).body;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', result: { status_code: 200, body } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  keyDir = mkdtempSync(join(tmpdir(), 'sdk-bridge-secret-lists-'));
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
  broker = await sdkBroker(connection, {
    search: 'sdk_search', read: 'sdk_read', invoke: 'sdk_invoke',
  });
}, 30000);

afterAll(async () => {
  connection?.close();
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  if (keyDir) rmSync(keyDir, { recursive: true, force: true });
});

/** The result the caller gets when the capability answers with this body. */
async function answer(body: Json): Promise<unknown> {
  return unwrap(await broker.invoke({
    capability: 'echo.test.lists', params: { body }, reason: 'list test', idempotency_key: 'one',
  }));
}

describe('sdk bridge lists under secret field names', () => {
  it.each(NAMES)('replaces every text in a list under %s', async (name) => {
    expect(await answer({ ok: true, [name]: [first, second], region: 'north' }))
      .toEqual({ ok: true, [name]: [MASK, MASK], region: 'north' });
  }, 20000);

  it('replaces texts in nested lists and in fields at every depth', async () => {
    const body = (one: string, two: string): Json => ({
      ok: true,
      password: [one, [two, [one]], []],
      connections: [{ host: 'main', login: { replies: [[{ refresh_token: [one, [two]] }]] } }],
    });
    expect(await answer(body(first, second))).toEqual(body(MASK, MASK));
  }, 20000);

  it.each(NAMES)('keeps empty text, null, numbers, flags and empty lists in %s', async (name) => {
    const rest = ['', null, 0, 7, true, false, [], ['', null]];
    expect(await answer({ ok: true, [name]: [...rest, first], spare: { [name]: [] } }))
      .toEqual({ ok: true, [name]: [...rest, MASK], spare: { [name]: [] } });
  }, 20000);

  it('judges an object in such a list by its own field names', async () => {
    const body = (one: string, two: string): Json => ({
      ok: true,
      password: [{ label: 'old', password: one, tags: ['b', 'a'] }, [{ label: 'new' }], two],
    });
    expect(await answer(body(first, second))).toEqual(body(MASK, MASK));
  }, 20000);

  it('keeps lists under ordinary names', async () => {
    const body = {
      ok: true,
      tags: ['b', 'a'],
      password_hint: ['first pet', ['street']],
      next_page_token: ['page two', 'page three'],
    };
    expect(await answer(body)).toEqual(body);
  }, 20000);

  it('still replaces a list under the exact names as a whole', async () => {
    const held = [first, [second], '', null];
    expect(await answer({ ok: true, api_key: held, authorization: held, 'x-echo-api-key': [] }))
      .toEqual({ ok: true, api_key: MASK, authorization: MASK, 'x-echo-api-key': MASK });
  }, 20000);

  it('still replaces a single text and judges a direct object by its own names', async () => {
    const body = (one: string, two: string): Json => ({
      ok: true,
      password: one,
      secret: { label: 'main', tags: ['b', 'a'], client_secret: [two] },
    });
    expect(await answer(body(first, second))).toEqual(body(MASK, MASK));
  }, 20000);
});
