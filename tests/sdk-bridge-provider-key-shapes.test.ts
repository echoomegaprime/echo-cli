import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioMcp } from '../src/prime/stdio.js';
import type { Json } from '../src/prime/hub.js';

// The bridge gets a clean environment. Where memory addresses are limited, node only starts with
// the switch this run was given.
const WASM_SWITCH = (process.env.NODE_OPTIONS ?? '').split(' ')
  .filter((option) => option === '--disable-wasm-trap-handler');
const BRIDGE = fileURLToPath(new URL('../src/bridge/sdk-stdio.ts', import.meta.url));
const REPO = fileURLToPath(new URL('..', import.meta.url));
const FAKE_KEY = 'sample-' + 'q'.repeat(12);

// Synthetic shapes, joined at run time: the shortest tail, one that ends in a hyphen, a long one.
const PREFIXES = ['proj-', 'svcacct-', 'ant-api03-'].map((kind) => 'sk-' + kind);
const TAILS = [
  ['Ab1', 'xxxx_Cd2', 'yyy'].join('-'),
  ['Ab1', 'xxxx_Cd2', 'yy', ''].join('-'),
  ['Ab1', 'x'.repeat(20), '_Cd2', 'y'.repeat(20)].join('-'),
];
const SHAPES = PREFIXES.flatMap((prefix) => TAILS.map((tail) => ({ prefix, tail })));

function object(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
}

/** The fake gate answers with the body the test put in the params. */
function gateHandler(req: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    const request = object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    const body = object(request.params).body;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', result: { status_code: 200, body } }));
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
  keyDir = mkdtempSync(join(tmpdir(), 'sdk-bridge-key-shapes-'));
  const keyFile = join(keyDir, 'bridge.env');
  writeFileSync(keyFile, `ECHO_PRIME_SDK_KEY=${FAKE_KEY}\n`);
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
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  if (keyDir) rmSync(keyDir, { recursive: true, force: true });
});

async function replyText(body: Json): Promise<string> {
  const args = { capability: 'echo.test.shapes', params: { body } };
  const raw = object(await connection.call('sdk_invoke', args));
  const content = Array.isArray(raw.content) ? object(raw.content[0]) : {};
  return String(content.text ?? '{}');
}

describe('sdk bridge provider key shapes', () => {
  it('replaces the whole key inside text and keeps the words around it', async () => {
    for (const { prefix, tail } of SHAPES) {
      const text = await replyText({ ok: true, note: `before ${prefix}${tail} after, (${prefix}${tail}).` });
      expect(text).not.toContain(tail);
      expect(JSON.parse(text)).toEqual({
        ok: true,
        note: 'before [REDACTED] after, ([REDACTED]).',
      });
    }
  }, 20000);

  it('replaces the key in the error text of a failing capability', async () => {
    for (const { prefix, tail } of SHAPES) {
      const error = `Incorrect key provided: ${prefix}${tail} was refused`;
      const text = await replyText({ ok: false, error });
      expect(text).not.toContain(tail);
      expect(JSON.parse(text)).toEqual({
        ok: false,
        error: 'Incorrect key provided: [REDACTED] was refused',
      });
    }
  }, 20000);

  it('replaces the key when it is a field name', async () => {
    for (const { prefix, tail } of SHAPES) {
      const text = await replyText({ ok: true, usage: { [prefix + tail]: 3, total: 4 } });
      expect(text).not.toContain(tail);
      expect(JSON.parse(text)).toEqual({ ok: true, usage: { '[REDACTED]': 3, total: 4 } });
    }
  }, 20000);

  it('still replaces plain keys, down to eight letters and digits', async () => {
    for (const tail of ['abcd1234', 'abcd1234'.repeat(3)]) {
      const text = await replyText({ ok: true, note: `before sk-${tail} after` });
      expect(JSON.parse(text)).toEqual({ ok: true, note: 'before [REDACTED] after' });
    }
  }, 20000);

  it('returns ordinary hyphenated words and other values unchanged', async () => {
    const body = {
      ok: true,
      note: 'see task-force-planning-overview and desk-side-support-rota today',
      'task-force-planning-overview': 'desk-side-support-rota',
      count: 7,
      ratio: 0.5,
      active: false,
      missing: null,
      list: ['first', 2, true, { id: 'keep-id' }],
    };
    expect(JSON.parse(await replyText(body))).toEqual(body);
  }, 20000);
});
