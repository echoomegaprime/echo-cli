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

describe('saved default domain in engine query', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-default-domain-'));
    writeFileSync(join(root, 'fetch-preload.mjs'), PRELOAD);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function runCli(args: string[]): string {
    const preload = pathToFileURL(join(root, 'fetch-preload.mjs')).href;
    const imports = ['--import', import.meta.resolve('tsx'), '--import', preload];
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

  function saveDomain(domain: string): void {
    runCli(['config', 'set', 'defaultDomain', domain]);
  }

  function engineQuery(options: string[] = [], format = 'json'): string {
    const globals = ['--gateway', gateway, '--format', format];
    return runCli([...globals, 'engine', 'query', question, ...options]);
  }

  function onlyRequest(): RecordedRequest {
    const lines = readFileSync(join(root, 'requests.jsonl'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    return JSON.parse(lines[0]) as RecordedRequest;
  }

  it('sends one domain query for the saved domain', () => {
    saveDomain('tax');
    expect(JSON.parse(engineQuery())).toEqual(answer);
    const request = onlyRequest();
    expect(request.method).toBe('POST');
    expect(request.url).toBe(`${gateway}/engine/domain`);
    expect(request.body).toMatchObject({ domain: 'tax', query: question });
  }, 40000);

  it('prints the answer for the saved domain in the selected format', () => {
    saveDomain('tax');
    expect(engineQuery([], 'text')).toContain('answer: fixture answer');
    expect(onlyRequest().url).toBe(`${gateway}/engine/domain`);
  }, 40000);

  it.each(['legal', 'general', ''])('lets the explicit domain "%s" win', (domain) => {
    saveDomain('tax');
    expect(JSON.parse(engineQuery(['--domain', domain]))).toEqual(answer);
    const request = onlyRequest();
    expect(request.url).toBe(`${gateway}/engine/domain`);
    expect(request.body).toMatchObject({ domain, query: question });
  }, 40000);

  it('lets an explicit engine win over the saved domain', () => {
    saveDomain('tax');
    expect(JSON.parse(engineQuery(['--engine', 'LG01']))).toEqual(answer);
    const request = onlyRequest();
    expect(request.method).toBe('POST');
    expect(request.url).toBe(`${gateway}/engine/query`);
    expect(request.body).toMatchObject({ engine_id: 'LG01', query: question });
  }, 40000);

  it.each([
    ['was never set', undefined],
    ['is general', 'general'],
    ['is empty', ''],
  ])('searches across all engines when the saved domain %s', (_name, domain) => {
    if (domain !== undefined) saveDomain(domain);
    expect(JSON.parse(engineQuery())).toEqual(answer);
    const request = onlyRequest();
    const url = new URL(request.url);
    expect(request.method).toBe('GET');
    expect(url.origin + url.pathname).toBe(`${gateway}/engine/search`);
    expect(url.searchParams.get('q')).toBe(question);
    expect(url.searchParams.get('limit')).toBe('5');
  }, 40000);
});
