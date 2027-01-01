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
// No known token shape: only the quoted name tells that this is a credential.
const heldValue = 'plain held value';
const MASK = '[REDACTED]';
const NAMES = [
  'api_key', 'api-key', 'apikey', 'authorization', 'x-echo-api-key',
  'API_KEY', 'Authorization', 'X-Echo-API-Key', 'openai_api_key', 'Proxy-Authorization',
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
  keyDir = mkdtempSync(join(tmpdir(), 'sdk-bridge-quoted-name-'));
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
async function answer(body: Json): Promise<Json> {
  return object(unwrap(await broker.invoke({
    capability: 'echo.test.text', params: { body }, reason: 'text test', idempotency_key: 'one',
  })));
}

/** The stdout text the caller gets when the capability printed this text. */
async function printed(stdout: string): Promise<unknown> {
  return (await answer({ ok: true, stdout })).stdout;
}

describe('sdk bridge quoted credential names in text', () => {
  it.each(NAMES)('replaces the value of a quoted %s in both quote styles', async (name) => {
    const text = (value: string): string => `before {"${name}": "${value}", "region": "north"}\n`
      + `then {'${name}' :  '${value}', 'total': 3} after`;
    expect(await printed(text(heldValue))).toBe(text(MASK));
  }, 20000);

  it.each([
    ['a scheme word', '"', `Bearer ${heldValue}`],
    ['an escaped double quote', '"', 'first \\" second'],
    ['an escaped single quote', "'", "first \\' second"],
    ['an escaped backslash at the end', '"', 'first \\\\'],
    ['the other kind of quote', '"', "first ' second"],
    ['a bare credential name', '"', 'first api_key=second'],
  ])('replaces a value with %s completely', async (_label, quote, held) => {
    const text = (value: string): string => `{${quote}authorization${quote}: `
      + `${quote}${value}${quote}, ${quote}region${quote}: ${quote}north${quote}}`;
    expect(await printed(text(held))).toBe(text(MASK));
  }, 20000);

  it('replaces every value in pretty-printed JSON and keeps its layout', async () => {
    const text = (value: string): string => JSON.stringify({
      providers: [{ id: 'first', api_key: value }, { id: 'second', headers: { Authorization: value } }],
      total: 2,
    }, null, 2);
    expect(await printed(text(heldValue))).toBe(text(MASK));
  }, 20000);

  it.each([
    '{"uses_api_key": true, "api_key": null, "authorization": 7}',
    "{'requires_authorization': False, 'api_key': None}",
    '{"api_key_name": "main key", "authorization_status": "granted"}',
    '{"needs": ["api_key", "region"], "type": "authorization"}',
  ])('keeps %s as it is', async (text) => {
    expect(await printed(text)).toBe(text);
  }, 20000);

  it('keeps the present results for names without quotes', async () => {
    expect(await printed('Authorization: Basic heldword after-word'))
      .toBe(`Authorization: ${MASK} after-word`);
    expect(await printed(`authorization="${heldValue}" trailing words`))
      .toBe(`authorization="${MASK}" trailing words`);
  }, 20000);

  it('still replaces real object fields by their names', async () => {
    const body = (value: string): Json => ({
      ok: true, stdout: 'done', api_key: value, headers: { 'Proxy-Authorization': value },
    });
    expect(await answer(body(heldValue))).toEqual(body(MASK));
  }, 20000);
});
