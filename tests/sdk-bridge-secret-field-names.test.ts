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
// No known token shape: only the field name tells that this is a credential.
const heldValue = 'plain held value';
const MASK = '[REDACTED]';
const NAMES = [
  'password', 'db_password', 'dbPassword', 'DB-PASSWORD',
  'passphrase', 'key_passphrase', 'keyPassphrase',
  'secret', 'client_secret', 'clientSecret', 'Client-Secret',
  'secret_key', 'secretKey', 'app-secret-key',
  'secret_access_key', 'secretAccessKey', 'AWS_SECRET_ACCESS_KEY', 'secret-access-key',
  'private_key', 'privateKey', 'ssh-private-key',
  'access_token', 'accessToken', 'accesstoken', 'user_access_token',
  'refresh_token', 'refreshToken', 'Refresh-Token',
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
  keyDir = mkdtempSync(join(tmpdir(), 'sdk-bridge-secret-names-'));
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
    capability: 'echo.test.fields', params: { body }, reason: 'field test', idempotency_key: 'one',
  }));
}

describe('sdk bridge secret field names', () => {
  it.each(NAMES)('replaces the text in %s and keeps the field name', async (name) => {
    expect(await answer({ ok: true, [name]: heldValue, region: 'north' }))
      .toEqual({ ok: true, [name]: MASK, region: 'north' });
  }, 20000);

  it('replaces the text at every depth and keeps the rest of the structure', async () => {
    const body = (value: string): Json => ({
      ok: true,
      connections: [
        { host: 'first', port: 5432, db_password: value, tags: ['b', 'a'] },
        { host: 'second', login: { replies: [[{ accessToken: value, expires_in: 3600 }]] } },
        'third',
      ],
      secret: { client_secret: value, label: 'main' },
      total: 3,
    });
    expect(await answer(body(heldValue))).toEqual(body(MASK));
  }, 20000);

  it.each(NAMES)('keeps flags, null, numbers, objects and empty text under %s', async (name) => {
    const values = [true, false, null, 0, 7, '', { type: 'string', description: 'The one to use' }];
    const body = { ok: true, items: values.map((value) => ({ [name]: value })) };
    expect(await answer(body)).toEqual(body);
  }, 20000);

  it('keeps the text where the name does not end in a credential word', async () => {
    const body = {
      ok: true,
      password_hint: 'first pet',
      secret_name: 'main database',
      access_token_count: 'two',
      private_key_path: 'keys/main',
      next_page_token: 'page two',
      primary_key: 'id',
    };
    expect(await answer(body)).toEqual(body);
  }, 20000);

  it('still replaces the exact names whatever their value is, and prefixed text', async () => {
    const values = [heldValue, '', true, null, 7, { type: 'string' }];
    const items = values.map((value) => ({
      api_key: value, authorization: value, 'x-echo-api-key': value,
    }));
    const masked = { api_key: MASK, authorization: MASK, 'x-echo-api-key': MASK };
    expect(await answer({ ok: true, items, openai_api_key: heldValue }))
      .toEqual({ ok: true, items: values.map(() => masked), openai_api_key: MASK });
  }, 20000);
});
