import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const oldKey = ['old', 'fixture', 'key', 'aaaa'].join('-');
const newKey = ['new', 'fixture', 'key', 'bbbb'].join('-');

function runCli(root: string, args: string[], preload?: string): string {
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
  return result.stdout + result.stderr;
}

function readSettings(root: string): { apiKey: string; defaultDomain: string } {
  const path = runCli(root, ['config', 'path']).trim();
  const settings = JSON.parse(readFileSync(path, 'utf8')) as { apiKey: string; defaultDomain: string };
  return { apiKey: settings.apiKey, defaultDomain: settings.defaultDomain };
}

const PRELOAD = `
import { readFileSync, writeFileSync } from 'node:fs';
const answer = JSON.parse(readFileSync(new URL('./fetch-answer.json', import.meta.url), 'utf8'));
globalThis.fetch = async (_url, init) => {
  if (answer.headerPath) writeFileSync(answer.headerPath, new Headers(init?.headers).get('X-Echo-API-Key') ?? '');
  return new Response(answer.response, { status: answer.status, headers: { 'content-type': 'application/json' } });
};
`;

function writeFetchPreload(root: string, response: string, status = 200, headerPath?: string): string {
  const preload = join(root, 'fetch-preload.mjs');
  writeFileSync(join(root, 'fetch-answer.json'), JSON.stringify({ response, status, headerPath }));
  writeFileSync(preload, PRELOAD);
  return preload;
}

describe('CLI init API key persistence', () => {
  it('preserves an existing key and settings when verification cannot reach the gateway', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-cli-init-network-'));
    try {
      runCli(root, ['config', 'set', 'apiKey', oldKey]);
      runCli(root, ['config', 'set', 'defaultDomain', 'tax']);
      const output = runCli(root, ['init', newKey], writeFetchPreload(root, 'not-json'));
      expect(output).toContain('Failed to connect');
      expect(readSettings(root)).toEqual({ apiKey: oldKey, defaultDomain: 'tax' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('preserves an existing key when verification returns an HTTP 401 error', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-cli-init-unauthorized-'));
    try {
      runCli(root, ['config', 'set', 'apiKey', oldKey]);
      const response = JSON.stringify({ success: false, data: null, error: { message: 'unauthorized', code: 'AUTH' }, meta: {} });
      const output = runCli(root, ['init', newKey], writeFetchPreload(root, response, 401));
      expect(output).toContain('Failed to connect');
      expect(readSettings(root)).toEqual({ apiKey: oldKey, defaultDomain: 'general' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('leaves no key after a failed init when no key was saved', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-cli-init-empty-'));
    try {
      runCli(root, ['init', newKey], writeFetchPreload(root, 'not-json'));
      expect(readSettings(root).apiKey).toBe('');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('saves the verified key, sends it in the header, and preserves other settings', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-cli-init-success-'));
    try {
      runCli(root, ['config', 'set', 'apiKey', oldKey]);
      runCli(root, ['config', 'set', 'defaultDomain', 'legal']);
      const headerPath = join(root, 'header.txt');
      const preload = writeFetchPreload(root, JSON.stringify({ success: true, data: { version: '1', services: [] }, error: null, meta: {} }), 200, headerPath);
      const output = runCli(root, ['init', newKey], preload);
      expect(output).toContain('Connected to Echo Prime Gateway');
      expect(readFileSync(headerPath, 'utf8')).toBe(newKey);
      expect(readSettings(root)).toEqual({ apiKey: newKey, defaultDomain: 'legal' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
