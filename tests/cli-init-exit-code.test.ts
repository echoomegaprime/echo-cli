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

interface FetchAnswer {
  response?: string;
  status?: number;
  networkError?: string;
}

const PRELOAD = `
import { readFileSync } from 'node:fs';
const answer = JSON.parse(readFileSync(new URL('./fetch-answer.json', import.meta.url), 'utf8'));
globalThis.fetch = async () => {
  if (answer.networkError) throw new TypeError(answer.networkError);
  return new Response(answer.response, { status: answer.status });
};
`;

function writeFetchPreload(answer: FetchAnswer): string {
  const preload = join(root, 'fetch-preload.mjs');
  writeFileSync(join(root, 'fetch-answer.json'), JSON.stringify(answer));
  writeFileSync(preload, PRELOAD);
  return preload;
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

  it.each<[string, FetchAnswer]>([
    ['the gateway answers with HTTP 401', { response: unauthorized, status: 401 }],
    ['the request fails at the network level', { networkError: 'fetch failed' }],
    ['the answer is not valid JSON', { response: 'not-json', status: 200 }],
  ])('exits with 1 and keeps the saved key when %s', (_name, answer) => {
    const result = runCli(['init', newKey], writeFetchPreload(answer));
    expect(result.output).toContain('Failed to connect');
    expect(result.status).toBe(1);
    expect(savedKey()).toBe(oldKey);
  }, TEST_TIMEOUT);

  it('exits with 0 and saves the key when the gateway accepts it', () => {
    const preload = writeFetchPreload({ response: healthy, status: 200 });
    const result = runCli(['init', newKey], preload);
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
