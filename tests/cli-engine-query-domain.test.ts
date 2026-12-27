import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const gateway = 'http://gateway.test';
const question = 'What is MACRS depreciation?';
const answer = { answer: 'fixture answer', results: [{ id: 'TX14' }] };

const PRELOAD = `
import { appendFileSync } from 'node:fs';
const log = new URL('./requests.jsonl', import.meta.url);
globalThis.fetch = async (url, init) => {
  const body = init?.body ? JSON.parse(init.body) : null;
  const method = init?.method ?? 'GET';
  appendFileSync(log, JSON.stringify({ method, url: String(url), body }) + '\\n');
  return new Response(JSON.stringify({
    success: true,
    data: ${JSON.stringify(answer)},
    error: null,
    meta: { ts: 'now', version: '1.0', name: 'test' }
  }), { status: 200, headers: { 'content-type': 'application/json' } });
};
`;

interface RecordedRequest {
  method: string;
  url: string;
  body: Record<string, unknown> | null;
}

describe('engine query routing', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-engine-query-'));
    writeFileSync(join(root, 'fetch-preload.mjs'), PRELOAD);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function engineQuery(options: string[], format = 'json'): string {
    const preload = pathToFileURL(join(root, 'fetch-preload.mjs')).href;
    const imports = ['--import', import.meta.resolve('tsx'), '--import', preload];
    const globals = ['--gateway', gateway, '-f', format];
    const args = [...globals, 'engine', 'query', question, ...options];
    return execFileSync(process.execPath, [...imports, entry, ...args], {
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

  function onlyRequest(): RecordedRequest {
    const lines = readFileSync(join(root, 'requests.jsonl'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    return JSON.parse(lines[0]) as RecordedRequest;
  }

  it.each(['--domain', '-d'])('sends one domain query for %s', (flag) => {
    const output = engineQuery([flag, 'tax']);
    expect(JSON.parse(output)).toEqual(answer);
    const request = onlyRequest();
    expect(request.method).toBe('POST');
    expect(request.url).toBe(`${gateway}/engine/domain`);
    expect(request.body).toMatchObject({ domain: 'tax', query: question });
  }, 20000);

  it('prints the domain answer in the selected format', () => {
    expect(engineQuery(['--domain', 'tax'], 'text')).toContain('answer: fixture answer');
    expect(onlyRequest().url).toBe(`${gateway}/engine/domain`);
  }, 20000);

  it('does not widen an empty domain to a search across all engines', () => {
    engineQuery(['--domain', '']);
    const request = onlyRequest();
    expect(request.url).toBe(`${gateway}/engine/domain`);
    expect(request.body).toMatchObject({ domain: '', query: question });
  }, 20000);

  it.each([
    ['without a domain', ['--engine', 'TX14']],
    ['with a domain', ['--engine', 'TX14', '--domain', 'tax']],
  ])('sends one engine query for an engine %s', (_name, options) => {
    expect(JSON.parse(engineQuery(options))).toEqual(answer);
    const request = onlyRequest();
    expect(request.method).toBe('POST');
    expect(request.url).toBe(`${gateway}/engine/query`);
    expect(request.body).toMatchObject({ engine_id: 'TX14', query: question });
  }, 20000);

  it('sends one search across all engines when neither option is given', () => {
    expect(JSON.parse(engineQuery([]))).toEqual(answer);
    const request = onlyRequest();
    const url = new URL(request.url);
    expect(request.method).toBe('GET');
    expect(url.origin + url.pathname).toBe(`${gateway}/engine/search`);
    expect(url.searchParams.get('q')).toBe(question);
    expect(url.searchParams.get('limit')).toBe('5');
  }, 20000);
});
