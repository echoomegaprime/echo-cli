import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const oldKey = ['old', 'fixture', 'key', 'aaaa'].join('-');
const newKey = ['new', 'fixture', 'key', 'bbbb'].join('-');
const TEST_TIMEOUT = 60000;

let root: string;

function runCli(args: string[], preload?: string): { status: number | null; output: string } {
  const imports = ['--import', import.meta.resolve('tsx')];
  if (preload) imports.push('--import', pathToFileURL(preload).href);
  const result = spawnSync(process.execPath, [...imports, entry, ...args], {
    cwd: root,
    timeout: 15000,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      CI: '1',
      NO_COLOR: '1',
      HOME: root,
      USERPROFILE: root,
      XDG_CONFIG_HOME: join(root, 'config'),
      XDG_CACHE_HOME: join(root, 'cache'),
      APPDATA: join(root, 'appdata'),
      LOCALAPPDATA: join(root, 'localappdata'),
      ECHO_API_KEY: '',
      ECHO_GATEWAY_URL: '',
    },
  });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}

function savedKey(): string {
  const path = runCli(['config', 'path']).output.trim();
  return (JSON.parse(readFileSync(path, 'utf8')) as { apiKey: string }).apiKey;
}

function writeFetchPreload(statement: string): string {
  const preload = join(root, 'fetch-preload.mjs');
  writeFileSync(preload, `globalThis.fetch = async () => { ${statement} };\n`);
  return preload;
}

function respondWith(body: string, status: number): string {
  return `return new Response(${JSON.stringify(body)}, { status: ${status} });`;
}

const unauthorized = JSON.stringify({
  success: false,
  data: null,
  error: { message: 'unauthorized', code: 'AUTH' },
  meta: {},
});
const healthy = JSON.stringify({
  success: true,
  data: { version: '1', services: [] },
  error: null,
  meta: {},
});

describe('CLI init exit code', () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-init-exit-'));
    expect(runCli(['config', 'set', 'apiKey', oldKey]).status).toBe(0);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it.each([
    ['the gateway answers with HTTP 401', respondWith(unauthorized, 401)],
    ['the request fails at the network level', "throw new TypeError('fetch failed');"],
    ['the answer is not valid JSON', respondWith('not-json', 200)],
  ])('exits with 1 and keeps the saved key when %s', (_name, statement) => {
    const result = runCli(['init', newKey], writeFetchPreload(statement));
    expect(result.output).toContain('Failed to connect');
    expect(result.status).toBe(1);
    expect(savedKey()).toBe(oldKey);
  }, TEST_TIMEOUT);

  it('exits with 0 and saves the key when the gateway accepts it', () => {
    const result = runCli(['init', newKey], writeFetchPreload(respondWith(healthy, 200)));
    expect(result.output).toContain('Connected to Echo Prime Gateway');
    expect(result.status).toBe(0);
    expect(savedKey()).toBe(newKey);
  }, TEST_TIMEOUT);

  it('exits with 0 and prints the setup instructions without a key', () => {
    const result = runCli(['init']);
    expect(result.output).toContain('Get your API key at');
    expect(result.output).toContain('echo init <your-api-key>');
    expect(result.status).toBe(0);
    expect(savedKey()).toBe(oldKey);
  }, TEST_TIMEOUT);
});
