import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const gateway = 'http://gateway.test';

const PRELOAD = `
import { appendFileSync } from 'node:fs';
const log = new URL('./requests.jsonl', import.meta.url);
globalThis.fetch = async (url, init) => {
  const body = init?.body ? JSON.parse(init.body) : null;
  const request = { method: init?.method ?? 'GET', url: String(url), body };
  appendFileSync(log, JSON.stringify(request) + '\\n');
  return new Response(JSON.stringify({
    success: true,
    data: { id: 'sample-result' },
    error: null,
    meta: { ts: 'now', version: '1.0', name: 'test' }
  }), { status: 200, headers: { 'content-type': 'application/json' } });
};
`;

describe('worker call --body', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-worker-body-'));
    writeFileSync(join(root, 'fetch-preload.mjs'), PRELOAD);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function workerCall(method: string, bodyArgs: string[]) {
    const preload = pathToFileURL(join(root, 'fetch-preload.mjs')).href;
    return spawnSync(process.execPath, [
      '--import', import.meta.resolve('tsx'), '--import', preload, entry,
      '--gateway', gateway, '-f', 'json',
      'worker', 'call', 'sample-worker', '/items', '--method', method, ...bodyArgs,
    ], {
      cwd: root,
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        CI: '1',
        NO_COLOR: '1',
        ECHO_API_KEY: 'sample-key',
        HOME: root,
        USERPROFILE: root,
        XDG_CONFIG_HOME: join(root, 'config'),
        XDG_CACHE_HOME: join(root, 'cache'),
        APPDATA: join(root, 'appdata'),
        LOCALAPPDATA: join(root, 'localappdata'),
      },
    });
  }

  function requests(): unknown[] {
    const log = join(root, 'requests.jsonl');
    if (!existsSync(log)) return [];
    return readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line) as unknown);
  }

  function sentCall(method: string, extra: { body?: unknown } = {}) {
    return {
      method: 'POST',
      url: `${gateway}/worker/call`,
      body: { worker: 'sample-worker', path: '/items', method, ...extra },
    };
  }

  it.each([
    ['--body', ''],
    ['-b', ''],
    ['--body', ' '],
    ['--body', '{broken'],
    ['-b', 'plain'],
  ])('refuses %s "%s" without sending a request', (option, value) => {
    const result = workerCall('POST', [option, value]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid JSON body');
    expect(requests()).toEqual([]);
  }, 20000);

  it.each(['GET', 'DELETE'])('sends a %s call without a body field when it is left out', (method) => {
    expect(workerCall(method, []).status).toBe(0);
    expect(requests()).toStrictEqual([sentCall(method)]);
  }, 20000);

  it.each(['{}', '{"name":"sample","list":[1,null]}', '[]', '[1,{"a":2}]'])(
    'sends the JSON body %s unchanged',
    (value) => {
      expect(workerCall('POST', ['--body', value]).status).toBe(0);
      const body = JSON.parse(value) as unknown;
      expect(requests()).toStrictEqual([sentCall('POST', { body })]);
    },
    20000,
  );
});
