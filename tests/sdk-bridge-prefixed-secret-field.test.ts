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
const PREFIXED = [
  'openai_api_key', 'x-api-key', 'proxy_authorization', 'Proxy-Authorization',
  'OPENAI_API_KEY', 'X-Api-Key', 'openaiApiKey', 'openai_apikey', 'openai-api-key',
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
  keyDir = mkdtempSync(join(tmpdir(), 'sdk-bridge-prefixed-field-'));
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

describe('sdk bridge prefixed secret fields', () => {
  it.each(PREFIXED)('replaces the text in %s and keeps the field name', async (name) => {
    expect(await answer({ ok: true, [name]: heldValue, region: 'north' }))
      .toEqual({ ok: true, [name]: MASK, region: 'north' });
  }, 20000);

  it('replaces the text at every depth and keeps the rest of the structure', async () => {
    const body = (value: string): Json => ({
      ok: true,
      providers: [
        { id: 'first', openai_api_key: value, models: ['b', 'a'] },
        { id: 'second', settings: { headers: [{ 'Proxy-Authorization': value, retries: 2 }] } },
        'third',
      ],
      total: 3,
    });
    expect(await answer(body(heldValue))).toEqual(body(MASK));
  }, 20000);

  it('keeps flags, null, objects and empty text under a prefixed name', async () => {
    const body = {
      ok: true,
      uses_api_key: true,
      requires_authorization: false,
      'x-api-key': null,
      parameters: { openai_api_key: { type: 'string', description: 'The key to use' } },
      backup_api_key: '',
    };
    expect(await answer(body)).toEqual(body);
  }, 20000);

  it('still replaces the exact names whatever their value is', async () => {
    const values = [heldValue, '', true, null, 7, { type: 'string' }, ['one']];
    const items = values.map((value) => ({
      api_key: value, authorization: value, 'x-echo-api-key': value,
    }));
    const masked = { api_key: MASK, authorization: MASK, 'x-echo-api-key': MASK };
    expect(await answer({ ok: true, items })).toEqual({ ok: true, items: values.map(() => masked) });
  }, 20000);

  it('keeps the text where the credential word is not at the end of the name', async () => {
    const body = {
      ok: true,
      api_key_name: 'main key',
      authorization_status: 'granted',
      openai_api_key_id: 'key-one',
    };
    expect(await answer(body)).toEqual(body);
  }, 20000);
});
