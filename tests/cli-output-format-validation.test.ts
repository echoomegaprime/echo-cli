import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const answer = { status: 'ok', version: '1.0' };

const PRELOAD = `
import { appendFileSync } from 'node:fs';
const log = new URL('./requests.log', import.meta.url);
globalThis.fetch = async (url) => {
  appendFileSync(log, String(url) + '\\n');
  return new Response(JSON.stringify({
    success: true,
    data: ${JSON.stringify(answer)},
    error: null,
    meta: { ts: 'now', version: '1.0', name: 'test' }
  }), { status: 200, headers: { 'content-type': 'application/json' } });
};
`;

describe('CLI output format validation', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-format-validation-'));
    writeFileSync(join(root, 'fetch-preload.mjs'), PRELOAD);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function runCli(args: string[]): { status: number | null; stdout: string; output: string } {
    const preload = pathToFileURL(join(root, 'fetch-preload.mjs')).href;
    const result = spawnSync(process.execPath, [
      '--import', import.meta.resolve('tsx'), '--import', preload, entry,
      '--gateway', 'http://gateway.test', ...args,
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
    return {
      status: result.status,
      stdout: result.stdout,
      output: `${result.stdout}${result.stderr}`,
    };
  }

  function requestCount(): number {
    const path = join(root, 'requests.log');
    return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').length : 0;
  }

  it.each([
    [['-f', 'yaml', 'status']],
    [['--format', 'jsn', 'status']],
    [['--format=JSON', 'status']],
    [['status', '-f', 'yaml']],
  ])('rejects %j before requesting', (args) => {
    const result = runCli(args);
    expect(result.status).toBe(1);
    expect(result.output).toMatch(/format/i);
    expect(result.output).toContain('json, table, text');
    expect(result.output).not.toContain('status: ok');
    expect(requestCount()).toBe(0);
  }, 40000);

  it('refuses to save an unknown format and keeps the saved one', () => {
    expect(runCli(['config', 'set', 'outputFormat', 'json']).status).toBe(0);

    const rejected = runCli(['config', 'set', 'outputFormat', 'yaml']);
    expect(rejected.status).toBe(1);
    expect(rejected.output).toMatch(/format/i);
    expect(rejected.output).not.toContain('outputFormat = ');

    expect(runCli(['config', 'get', 'outputFormat']).stdout.trim()).toBe('json');
    expect(JSON.parse(runCli(['status']).stdout)).toEqual(answer);
  }, 70000);

  it.each(['json', 'table', 'text'])('accepts %s as an option and as the saved format', (format) => {
    const short = runCli(['-f', format, 'status']);
    expect(short.status).toBe(0);
    expect(short.stdout).toMatch(/status.*ok/);
    expect(runCli(['--format', format, 'status'])).toMatchObject({
      status: 0, stdout: short.stdout,
    });

    const saved = runCli(['config', 'set', 'outputFormat', format]);
    expect(saved.status).toBe(0);
    expect(saved.output).toContain(`outputFormat = ${format}`);
    expect(runCli(['status'])).toMatchObject({ status: 0, stdout: short.stdout });
    expect(requestCount()).toBe(3);
  }, 70000);

  it('prints text when nothing is saved and still saves other keys', () => {
    expect(runCli(['status']).stdout).toContain('status: ok');
    expect(runCli(['config', 'set', 'defaultDomain', 'yaml']).status).toBe(0);
    expect(runCli(['config', 'get', 'defaultDomain']).stdout.trim()).toBe('yaml');
  }, 55000);
});
