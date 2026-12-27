import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioMcp } from '../src/prime/stdio.js';
import type { Json } from '../src/prime/hub.js';

const BRIDGE = fileURLToPath(new URL('../src/bridge/sdk-stdio.ts', import.meta.url));
const REPO = fileURLToPath(new URL('..', import.meta.url));
const fakeKey = 'sample-' + 'q'.repeat(12);
const echoedValue = 'sample-' + 'z'.repeat(12);

function object(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
}

function responseEnvelope(body: Json): string {
  return JSON.stringify({ status: 'ok', result: { status_code: 200, body } });
}

function gateHandler(req: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    const request = object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    const capability = String(request.capability ?? '');
    const params = object(request.params);
    const testCase = String(params.case ?? '');
    if (testCase === 'http-object') {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: { name: 'ValidationError', field: 'token', nested: { api_key: echoedValue, region: 'test-region' } } }));
      return;
    }
    if (testCase === 'http-list') {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: [{ message: 'first', authorization: `Bearer ${echoedValue}` }, { field: 'second', 'x-echo-api-key': echoedValue }] }));
      return;
    }
    if (testCase === 'body-object') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(responseEnvelope({ ok: false, detail: { name: 'Denied', authorization: `Bearer ${echoedValue}`, message: 'keep-readable' } }));
      return;
    }
    if (testCase === 'plain-string') {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: `bad api_key: ${echoedValue} keep-readable` }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(responseEnvelope({ ok: true, capability }));
  });
}

let server: Server;
let connection: StdioMcp;
let keyDir: string;

beforeAll(async () => {
  server = createServer(gateHandler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  keyDir = mkdtempSync(join(tmpdir(), 'sdk-bridge-structured-'));
  const keyFile = join(keyDir, 'bridge.env');
  writeFileSync(keyFile, `ECHO_PRIME_SDK_KEY=${fakeKey}\n`);
  connection = await StdioMcp.connect({
    command: process.execPath,
    args: ['--import', 'tsx', BRIDGE],
    cwd: REPO,
    env: { ECHO_GATE_URL: `http://127.0.0.1:${port}/sdk/invoke`, ECHO_PRIME_SDK_KEY_FILE: keyFile },
  }, 15000);
}, 30000);

afterAll(async () => {
  connection?.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (keyDir) rmSync(keyDir, { recursive: true, force: true });
});

async function invoke(testCase: string): Promise<Json> {
  const raw = object(await connection.call('sdk_invoke', { capability: 'echo.test.structured', params: { case: testCase } }));
  const content = Array.isArray(raw.content) ? object(raw.content[0]) : {};
  return object(JSON.parse(String(content.text ?? '{}')));
}

describe('sdk bridge structured error detail redaction', () => {
  it('redacts secret fields recursively in HTTP object and list details', async () => {
    for (const testCase of ['http-object', 'http-list']) {
      const result = await invoke(testCase);
      expect(result.ok).toBe(false);
      expect(String(result.error)).not.toContain(echoedValue);
      expect(String(result.error)).toContain(testCase === 'http-object' ? 'ValidationError' : 'first');
      expect(String(result.error)).toContain(testCase === 'http-object' ? 'test-region' : 'second');
      expect(String(result.error).length).toBeLessThanOrEqual(600);
    }
  }, 20000);

  it('redacts structured detail from a capability body failure, including the scheme', async () => {
    const result = await invoke('body-object');
    expect(result.ok).toBe(false);
    expect(String(result.error)).not.toContain(echoedValue);
    expect(String(result.error)).not.toContain('Bearer');
    expect(String(result.error)).toContain('keep-readable');
  }, 20000);

  it('keeps the existing inline redaction for plain string detail', async () => {
    const result = await invoke('plain-string');
    expect(result.ok).toBe(false);
    expect(result.error).toBe('bad api_key: [REDACTED] keep-readable');
  }, 20000);
});
