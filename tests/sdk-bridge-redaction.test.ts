import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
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
const API_KEY = 'bridge-redaction-test-key';

let server: Server;
let connection: StdioMcp;
let broker: Awaited<ReturnType<typeof sdkBroker>>;
let keyDir: string;

function object(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
}

beforeAll(async () => {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const envelope = object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      const capability = String(envelope.capability ?? '');
      const params = object(envelope.params);
      const options = object(params.options);
      const finish = (body: unknown): void => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ status: 'ok', result: { status_code: 200, body } }));
      };
      if (capability === 'echo.caps.search') {
        finish({ caps: [
          { id: 'echo.secret.first', description: 'ends x-echo-api-key: first-secret', tier: 3, scope: 'tier:3' },
          { id: 'echo.safe.second', description: 'two words remain', tier: 0, scope: 'tier:0' },
        ], query: options.q });
        return;
      }
      finish({
        ok: true,
        unchanged: ['first', 'second'],
        items: [{
          text: 'authorization="quoted-secret" trailing words',
          api_key: 'plain-secret',
          [API_KEY]: 'secret-field-value',
        }],
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  keyDir = mkdtempSync(join(tmpdir(), 'sdk-bridge-redaction-'));
  const keyFile = join(keyDir, 'sdk-bridge.env');
  writeFileSync(keyFile, 'ECHO_PRIME_SDK_KEY=' + API_KEY + '\n', { mode: 0o600 });
  connection = await StdioMcp.connect({
    command: process.execPath,
    args: [...WASM_SWITCH, '--import', 'tsx', BRIDGE],
    cwd: REPO,
    env: { ECHO_GATE_URL: 'http://127.0.0.1:' + port + '/sdk/invoke', ECHO_PRIME_SDK_KEY_FILE: keyFile },
  });
  broker = await sdkBroker(connection, { search: 'sdk_search', read: 'sdk_read', invoke: 'sdk_invoke' });
});

afterAll(async () => {
  connection?.close();
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  if (keyDir) rmSync(keyDir, { recursive: true, force: true });
});

describe('SDK bridge result redaction', () => {
  it('keeps every catalog row and its own tier and scope when a description contains a header secret', async () => {
    const rows = await broker.search('catalog-redaction');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: 'echo.secret.first', tier: 3, scope: 'tier:3' });
    expect(rows[1]).toMatchObject({ id: 'echo.safe.second', tier: 0, scope: 'tier:0' });
    expect(rows[0].description).toContain('[REDACTED]');
  });

  it('redacts quoted and unquoted secret values without changing result structure', async () => {
    const result = object(unwrap(await broker.invoke({ capability: 'echo.test.redaction', params: {} })));
    expect(result).toMatchObject({ ok: true, unchanged: ['first', 'second'] });
    const items = Array.isArray(result.items) ? result.items : [];
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      text: 'authorization="[REDACTED]" trailing words',
      api_key: '[REDACTED]',
      '[REDACTED]': '[REDACTED]',
    });
  });

  it('never emits the live API key in values or field names', async () => {
    const raw = await broker.invoke({ capability: 'echo.test.redaction', params: {} });
    expect(JSON.stringify(raw)).not.toContain(API_KEY);
  });
});
