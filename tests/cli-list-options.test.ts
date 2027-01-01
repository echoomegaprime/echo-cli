import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const gateway = 'http://gateway.test';
const hook = 'https://hooks.test/echo';

const PRELOAD = `
import { appendFileSync } from 'node:fs';
const log = new URL('./requests.jsonl', import.meta.url);
globalThis.fetch = async (url, init) => {
  const body = init?.body ? JSON.parse(init.body) : null;
  appendFileSync(log, JSON.stringify(body) + '\\n');
  return new Response(JSON.stringify({
    success: true,
    data: { id: 'sample-result' },
    error: null,
    meta: { ts: 'now', version: '1.0', name: 'test' }
  }), { status: 200, headers: { 'content-type': 'application/json' } });
};
`;

describe('CLI comma-separated options', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-list-'));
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

  function requestBodies(): Array<Record<string, unknown>> {
    const path = join(root, 'requests.jsonl');
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  }

  it.each([
    [['--tags', 'alpha,,beta,'], ['alpha', 'beta']],
    [['--tags', ', zeta ,  ,alpha'], ['zeta', 'alpha']],
    [['--tags', 'alpha, two words'], ['alpha', 'two words']],
    [['--tags', ''], []],
    [['--tags', ' , ,'], []],
    [[], []],
  ])('stores a memory with %j as tags %j', (option, tags) => {
    const result = runCli(['brain', 'store', 'sample memory', ...option]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Memory stored');
    expect(requestBodies()).toEqual([{ content: 'sample memory', importance: 5, tags }]);
  });

  it.each([
    [['--sources', ',knowledge,, engines , ,'], ['knowledge', 'engines']],
    [['--sources', 'brain,engines'], ['brain', 'engines']],
    [[], ['engines', 'knowledge', 'brain']],
  ])('searches with %j as sources %j', (option, sources) => {
    const result = runCli(['search', 'sample query', ...option]);
    expect(result.status).toBe(0);
    expect(requestBodies()).toEqual([{ query: 'sample query', sources, limit: 5 }]);
  });

  it.each([
    [['--events', ',forge.complete,, engine.query , ,'], ['forge.complete', 'engine.query']],
    [['--events', 'forge.complete'], ['forge.complete']],
    [[], ['engine.query', 'forge.complete']],
  ])('creates a webhook with %j as events %j', (option, events) => {
    const result = runCli(['webhooks', 'create', hook, ...option]);
    expect(result.status).toBe(0);
    expect(requestBodies()).toEqual([{ url: hook, events }]);
  });

  it.each([
    ['search', ['search', 'sample query', '--sources'], '', /sources/i],
    ['search', ['search', 'sample query', '--sources'], ' , ,', /sources/i],
    ['webhooks create', ['webhooks', 'create', hook, '--events'], '', /events/i],
    ['webhooks create', ['webhooks', 'create', hook, '--events'], ' , ,', /events/i],
  ])('rejects %s %j given %j before requesting', (_name, args, value, message) => {
    const result = runCli([...args, value]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(message);
    expect(requestBodies()).toEqual([]);
  });
});
