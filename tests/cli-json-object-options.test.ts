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

const commands = [
  {
    args: ['bots', 'deploy', 'sample-template'],
    option: '--config',
    field: 'config',
    worker: 'echo-bot-factory',
    path: '/deploy',
  },
  {
    args: ['scrapers', 'run', 'sample-template'],
    option: '--params',
    field: 'params',
    worker: 'echo-scraper-orchestrator',
    path: '/jobs',
  },
];

describe('CLI JSON object options', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-json-object-'));
    writeFileSync(join(root, 'fetch-preload.mjs'), PRELOAD);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function runCli(args: string[]) {
    const preload = pathToFileURL(join(root, 'fetch-preload.mjs')).href;
    return spawnSync(process.execPath, [
      '--import', import.meta.resolve('tsx'), '--import', preload, entry,
      '--gateway', gateway, '-f', 'json', ...args,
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

  function workerRequest(worker: string, path: string, body: unknown) {
    return {
      method: 'POST',
      url: `${gateway}/worker/call`,
      body: { worker, path, method: 'POST', body },
    };
  }

  describe.each(commands)('$option', ({ args, option, field, worker, path }) => {
    it.each(['null', '[]', '[{"a":1}]', '5', '0', 'true', 'false', '"text"', '""'])(
      'refuses %s, which is JSON but not an object',
      (value) => {
        const result = runCli([...args, option, value]);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(`Invalid JSON ${field}: must be a JSON object`);
        expect(requests()).toEqual([]);
      },
      20000,
    );

    it.each(['{broken', 'plain', ''])('refuses the invalid JSON text "%s"', (value) => {
      const result = runCli([...args, option, value]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`Invalid JSON ${field}`);
      expect(requests()).toEqual([]);
    }, 20000);

    it.each(['{}', '{"name":"sample","nested":{"list":[1,null],"on":true}}'])(
      'sends the object %s unchanged',
      (value) => {
        expect(runCli([...args, option, value]).status).toBe(0);
        const body = { template_id: 'sample-template', [field]: JSON.parse(value) as unknown };
        expect(requests()).toEqual([workerRequest(worker, path, body)]);
      },
      20000,
    );

    it('sends an empty object when the option is left out', () => {
      expect(runCli(args).status).toBe(0);
      const body = { template_id: 'sample-template', [field]: {} };
      expect(requests()).toEqual([workerRequest(worker, path, body)]);
    }, 20000);
  });

  it('still sends a JSON list as the worker call body', () => {
    const args = ['worker', 'call', 'sample-worker', '/items', '--method', 'POST'];
    expect(runCli([...args, '--body', '[1,{"a":2}]']).status).toBe(0);
    expect(requests()).toEqual([workerRequest('sample-worker', '/items', [1, { a: 2 }])]);
  }, 20000);
});
