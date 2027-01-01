import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const TEST_TIMEOUT = 30000;

interface NpxCall {
  args: string[];
  cwd: string;
}

let root: string;
let bin: string;
let worker: string;
let log: string;

// A stand-in npx for POSIX shells and for cmd.exe; both hand over to the same recorder.
function writeNpx(exitCode: number): void {
  const recorder = join(bin, 'recorder.mjs');
  writeFileSync(recorder, [
    "import { appendFileSync } from 'node:fs';",
    'const call = { args: process.argv.slice(2), cwd: process.cwd() };',
    `appendFileSync(${JSON.stringify(log)}, JSON.stringify(call) + '\\n');`,
    `process.exitCode = ${exitCode};`,
    '',
  ].join('\n'));
  const command = `"${process.execPath}" "${recorder}"`;
  writeFileSync(join(bin, 'npx'), `#!/bin/sh\nexec ${command} "$@"\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'npx.cmd'), `@${command} %*\r\n`);
}

function deploy(...options: string[]): { status: number | null; output: string } {
  const args = ['--import', import.meta.resolve('tsx'), entry, 'deploy', worker, ...options];
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    timeout: 15000,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PATH: bin + delimiter + (process.env.PATH ?? ''),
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

function npxCalls(): NpxCall[] {
  if (!existsSync(log)) return [];
  return readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line) as NpxCall);
}

describe('echo deploy result message', () => {
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'echo-cli-deploy-')));
    bin = join(root, 'bin');
    worker = join(root, 'worker');
    log = join(root, 'npx-calls.jsonl');
    mkdirSync(bin);
    mkdirSync(worker);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('says that nothing was deployed after a dry run', () => {
    writeNpx(0);
    const result = deploy('--dry-run');
    expect(result.output).not.toMatch(/deployed successfully/i);
    expect(result.output).toContain('Dry run — no changes will be made');
    expect(result.output).toContain('Nothing was deployed.');
    expect(npxCalls()).toEqual([{ args: ['wrangler', 'deploy', '--dry-run'], cwd: worker }]);
    expect(result.status).toBe(0);
  }, TEST_TIMEOUT);

  it('reports success after a real deploy', () => {
    writeNpx(0);
    const result = deploy();
    expect(result.output).toContain('Deployed successfully.');
    expect(result.output).not.toMatch(/dry run|nothing was deployed/i);
    expect(npxCalls()).toEqual([{ args: ['wrangler', 'deploy'], cwd: worker }]);
    expect(result.status).toBe(0);
  }, TEST_TIMEOUT);

  it.each<[string, string[]]>([
    ['a dry run', ['--dry-run']],
    ['a real deploy', []],
  ])('reports the failure and exits with 1 when wrangler fails in %s', (_name, options) => {
    writeNpx(3);
    const result = deploy(...options);
    expect(result.output).toContain('Deploy failed');
    expect(result.output).not.toMatch(/deployed successfully|nothing was deployed/i);
    expect(npxCalls()).toEqual([{ args: ['wrangler', 'deploy', ...options], cwd: worker }]);
    expect(result.status).toBe(1);
  }, TEST_TIMEOUT);
});
