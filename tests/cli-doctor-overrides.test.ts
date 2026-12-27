import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const storedGateway = 'http://stored.gateway.test';
const environmentGateway = 'http://environment.gateway.test';
const optionGateway = 'http://option.gateway.test';
const makeKey = (prefix: string, letter: string) => [prefix, letter.repeat(8)].join('-');

const PRELOAD = `
import { appendFileSync } from 'node:fs';
const log = new URL('./requests.jsonl', import.meta.url);
globalThis.fetch = async (url, init) => {
  const headers = new Headers(init?.headers);
  appendFileSync(log, JSON.stringify({ url: String(url), key: headers.get('X-Echo-API-Key') }) + '\\n');
  return new Response(JSON.stringify({
    success: true,
    data: String(url).endsWith('/health') ? { version: '1', services: [] } : { total_engines: 1, total_doctrines: 1 },
    error: null,
    meta: { ts: 'now', version: '1', name: 'test' }
  }), { status: 200, headers: { 'content-type': 'application/json' } });
};
`;

function runDoctor(root: string, args: string[], env: Record<string, string> = {}): string {
  const preload = join(root, 'fetch-preload.mjs');
  writeFileSync(preload, PRELOAD);
  return execFileSync(process.execPath, [
    '--import', import.meta.resolve('tsx'),
    '--import', pathToFileURL(preload).href,
    entry,
    ...args,
  ], {
    cwd: root,
    encoding: 'utf8',
    timeout: 15000,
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
      ...env,
    },
  });
}

function requests(root: string): Array<{ url: string; key: string | null }> {
  return readFileSync(join(root, 'requests.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
}

describe('doctor configuration overrides', () => {
  it('uses the command-line gateway and API key over environment and saved settings', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-cli-doctor-options-'));
    const key = makeKey('option-key', 'a');
    try {
      runDoctor(root, ['config', 'set', 'gatewayUrl', storedGateway]);
      const output = runDoctor(root, ['--gateway', optionGateway, '--api-key', key, 'doctor'], {
        ECHO_GATEWAY_URL: environmentGateway,
        ECHO_API_KEY: makeKey('environment-key', 'b'),
      });
      expect(output).toContain(`Gateway URL: ${optionGateway}`);
      expect(output).not.toContain(key);
      expect(requests(root)).toEqual([
        { url: `${optionGateway}/health`, key },
        { url: `${optionGateway}/engine/stats`, key },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses the environment gateway and API key when command-line overrides are absent', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-cli-doctor-environment-'));
    const key = makeKey('environment-key', 'c');
    try {
      runDoctor(root, ['config', 'set', 'gatewayUrl', storedGateway]);
      const output = runDoctor(root, ['doctor'], { ECHO_GATEWAY_URL: environmentGateway, ECHO_API_KEY: key });
      expect(output).toContain(`Gateway URL: ${environmentGateway}`);
      expect(requests(root).every(request => new URL(request.url).origin === environmentGateway)).toBe(true);
      expect(requests(root).every(request => request.key === key)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses saved settings when no gateway or API-key overrides are present', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-cli-doctor-saved-'));
    const key = makeKey('saved-key', 'd');
    try {
      runDoctor(root, ['config', 'set', 'gatewayUrl', storedGateway]);
      runDoctor(root, ['config', 'set', 'apiKey', key]);
      const output = runDoctor(root, ['doctor']);
      expect(output).toContain(`Gateway URL: ${storedGateway}`);
      expect(requests(root).every(request => new URL(request.url).origin === storedGateway)).toBe(true);
      expect(requests(root).every(request => request.key === key)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not call the gateway when no API key is configured', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-cli-doctor-missing-key-'));
    try {
      const output = runDoctor(root, ['--gateway', optionGateway, 'doctor']);
      expect(output).toContain('API Key: Not configured');
      expect(output).toContain('Gateway Health: Skipped — no API key');
      expect(output).not.toContain('requests.jsonl');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
