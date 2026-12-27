import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioMcp } from '../src/prime/stdio.js';
import { sdkBroker } from '../src/prime/sdk.js';
import { unwrap, type Json } from '../src/prime/hub.js';

// The bridge gets a clean environment. Where memory addresses are limited, node only starts with the switch this run was given.
const WASM_SWITCH = (process.env.NODE_OPTIONS ?? '').split(' ').filter((option) => option === '--disable-wasm-trap-handler');
const BRIDGE = fileURLToPath(new URL('../src/bridge/sdk-stdio.ts', import.meta.url));
const REPO = fileURLToPath(new URL('..', import.meta.url));
const FAKE_KEY = 'test-key';
const credential = 'sample-' + 'q'.repeat(12);

function object(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
}

function envelope(body: Json): string {
  return JSON.stringify({ status: 'ok', result: { status_code: 200, body } });
}

function handler(req: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    const request = object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    const capability = String(request.capability ?? '');
    if (capability === 'echo.caps.search') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(envelope({ caps: [
        { id: 'echo.catalog.one', description: `Authorization: bEaReR ${credential} keep-this`, tier: 2, scope: 'tier:2' },
        { id: 'echo.catalog.two', description: 'unchanged description', tier: 0, scope: 'tier:0' },
      ] }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(envelope({
      text: `Authorization: BASIC ${credential} after-word\nnext-line`,
      quoted: 'Authorization: "Basic quoted-value" remains',
      key: 'x-echo-api-key: plain-key after-key',
      fields: [{ id: 'keep-id', tier: 1, scope: 'tier:1' }],
    }));
  });
}

let server: Server;
let connection: StdioMcp;
let keyDir: string;
let gateUrl: string;

beforeAll(async () => {
  server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  gateUrl = `http://127.0.0.1:${port}/sdk/invoke`;
  keyDir = mkdtempSync(join(tmpdir(), 'sdk-bridge-auth-'));
  const keyFile = join(keyDir, 'bridge.env');
  writeFileSync(keyFile, `ECHO_PRIME_SDK_KEY=${FAKE_KEY}\n`);
  connection = await StdioMcp.connect({
    command: process.execPath,
    args: [...WASM_SWITCH, '--import', 'tsx', BRIDGE],
    cwd: REPO,
    env: { ECHO_GATE_URL: gateUrl, ECHO_PRIME_SDK_KEY_FILE: keyFile },
  }, 15000);
}, 30000);

afterAll(async () => {
  connection?.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(keyDir, { recursive: true, force: true });
});

describe('sdk bridge authorization scheme redaction', () => {
  it('redacts unquoted Bearer and Basic credentials without dropping surrounding data', async () => {
    const broker = await sdkBroker(connection, { search: 'sdk_search', read: 'sdk_read', invoke: 'sdk_invoke' }, {});
    const result = object(unwrap(await broker.invoke({ capability: 'echo.test.result', params: {} })));
    expect(result.text).toBe('Authorization: [REDACTED] after-word\nnext-line');
    expect(result.quoted).toBe('Authorization: "[REDACTED]" remains');
    expect(result.key).toBe('x-echo-api-key: [REDACTED] after-key');
    expect(result.fields).toEqual([{ id: 'keep-id', tier: 1, scope: 'tier:1' }]);
  }, 20000);

  it('redacts authorization credentials in catalog descriptions while preserving row metadata', async () => {
    const broker = await sdkBroker(connection, { search: 'sdk_search', read: 'sdk_read', invoke: 'sdk_invoke' }, {});
    const rows = await broker.search('catalog');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: 'echo.catalog.one', tier: 2, scope: 'tier:2' });
    expect(rows[0].description).toBe('Authorization: [REDACTED] keep-this');
    expect(rows[1]).toMatchObject({ id: 'echo.catalog.two', tier: 0, scope: 'tier:0', description: 'unchanged description' });
  }, 20000);
});
