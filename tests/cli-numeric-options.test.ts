import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const gateway = 'http://gateway.test';
const answer = { results: [{ id: 'sample-result' }] };

const PRELOAD = `
import { appendFileSync } from 'node:fs';
const log = new URL('./requests.jsonl', import.meta.url);
globalThis.fetch = async (url, init) => {
  const body = init?.body ? JSON.parse(init.body) : null;
  appendFileSync(log, JSON.stringify({ method: init?.method ?? 'GET', url: String(url), body }) + '\\n');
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

describe('CLI numeric options', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-numeric-'));
    writeFileSync(join(root, 'fetch-preload.mjs'), PRELOAD);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function runCli(args: string[]): { status: number; stdout: string; stderr: string } {
    const preload = pathToFileURL(join(root, 'fetch-preload.mjs')).href;
    const command = [
      '--import', import.meta.resolve('tsx'), '--import', preload, entry,
      '--gateway', gateway, '-f', 'json', ...args,
    ];
    const options = {
      cwd: root,
      encoding: 'utf8' as const,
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
    };
    try {
      return { status: 0, stdout: execFileSync(process.execPath, command, options), stderr: '' };
    } catch (error) {
      const result = error as { status?: number; stdout?: string; stderr?: string };
      return {
        status: result.status ?? 1,
        stdout: String(result.stdout ?? ''),
        stderr: String(result.stderr || result.message || JSON.stringify({ status: result.status, signal: result.signal, code: result.code })),
      };
    }
  }

  function requests(): RecordedRequest[] {
    const path = join(root, 'requests.jsonl');
    try {
      return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as RecordedRequest);
    } catch {
      return [];
    }
  }

  it.each(['high', '5abc', '3.7', '0', '50'])('rejects invalid importance %s before requesting', (importance) => {
    const result = runCli(['brain', 'store', 'sample memory', '-i', importance]);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toMatch(/importance/i);
    expect(`${result.stdout}${result.stderr}`).not.toContain('Memory stored');
    expect(requests()).toHaveLength(0);
  });

  it('sends the requested and default brain importance', () => {
    expect(runCli(['brain', 'store', 'sample memory', '-i', '10']).status).toBe(0);
    expect(requests()[0].body).toMatchObject({ importance: 10 });
    expect(runCli(['brain', 'store', 'sample memory']).status).toBe(0);
    expect(requests()[1].body).toMatchObject({ importance: 5 });
  });

  it.each([
    ['engine', 'search'], ['knowledge', 'search'], ['brain', 'search'], ['search', null], ['tools', 'search'],
  ])('rejects invalid limit for %s %s', (group, subcommand) => {
    const args = subcommand ? [group, subcommand, 'sample query'] : [group, 'sample query'];
    args.push('-l', 'many');
    const result = runCli(args);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toMatch(/limit/i);
    expect(requests()).toHaveLength(0);
  });

  it('preserves engine search limits', () => {
    expect(runCli(['engine', 'search', 'sample query', '-l', '3']).status).toBe(0);
    expect(new URL(requests()[0].url).searchParams.get('limit')).toBe('3');
    expect(runCli(['engine', 'search', 'sample query']).status).toBe(0);
    expect(new URL(requests()[1].url).searchParams.get('limit')).toBe('10');
  });
});
