import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CLI_MANIFEST } from '../src/manifest.js';

const repository = fileURLToPath(new URL('..', import.meta.url));
const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));

/** Any request ends the process at once, so no error handler can hide it. */
const NO_NETWORK = `
globalThis.fetch = () => {
  process.stderr.write('unexpected network request');
  process.exit(9);
};
`;

/** Loads an entry file without running a command and prints its commands on the last line. */
const readCommands = (file: string) => `
import { Command } from 'commander';
const programs = [];
Command.prototype.parse = function () { programs.push(this); return this; };
Command.prototype.parseAsync = async function () { programs.push(this); return this; };
await import(${JSON.stringify(new URL(file, import.meta.url).href)});
const found = [];
const walk = (parent, path) => {
  for (const child of parent.commands) {
    const words = [...path, child.name()];
    if (child.commands.length) walk(child, words);
    else found.push({ command: words.join(' '), description: child.description() });
  }
};
for (const program of programs) walk(program, []);
console.log(JSON.stringify(found));
`;

interface Registered { command: string; description: string }
const sorted = (list: Registered[]) => list
  .map(({ command, description }) => ({ command, description }))
  .sort((a, b) => (a.command < b.command ? -1 : 1));

const idsWhere = (field: 'access' | 'runs' | 'risk', value: string, program: string) =>
  CLI_MANIFEST.actions
    .filter(action => action.program === program && action[field] === value)
    .map(action => action.command)
    .sort();

describe('CLI manifest', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-manifest-'));
    writeFileSync(join(root, 'no-network.mjs'), NO_NETWORK);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function runNode(args: string[]) {
    const preload = pathToFileURL(join(root, 'no-network.mjs')).href;
    return spawnSync(process.execPath, ['--import', 'tsx', '--import', preload, ...args], {
      cwd: repository,
      encoding: 'utf8',
      timeout: 30000,
      env: {
        ...process.env,
        CI: '1',
        NO_COLOR: '1',
        ECHO_API_KEY: undefined,
        HOME: root,
        USERPROFILE: root,
        XDG_CONFIG_HOME: join(root, 'config'),
        XDG_CACHE_HOME: join(root, 'cache'),
        APPDATA: join(root, 'appdata'),
        LOCALAPPDATA: join(root, 'localappdata'),
      },
    });
  }

  it.each([
    ['echo', '../src/index.ts'],
    ['echo-code', '../src/code-main.ts'],
  ])('lists exactly the commands %s registers, with their descriptions', (program, file) => {
    const child = runNode(['--input-type=module', '-e', readCommands(file)]);
    expect(child.status, child.stderr).toBe(0);
    const registered = JSON.parse(child.stdout.trim().split('\n').at(-1)!) as Registered[];
    const listed = CLI_MANIFEST.actions.filter(action => action.program === program);
    expect(sorted(listed)).toEqual(sorted(registered));
  }, 40000);

  it('prints only the manifest, without an API key, a request or regard for --format', () => {
    const formats = [[], ['--format', 'json'], ['--format', 'table'], ['--format', 'text']];
    for (const format of formats) {
      const child = runNode([entry, ...format, 'manifest']);
      expect(child.status, child.stderr).toBe(0);
      expect(JSON.parse(child.stdout)).toEqual(CLI_MANIFEST);
    }
  }, 130000);

  it('has a version and only the agreed fields and ids', () => {
    expect(Object.keys(CLI_MANIFEST).sort()).toEqual(['actions', 'manifestVersion']);
    expect(CLI_MANIFEST.manifestVersion).toMatch(/^\d+\.\d+\.\d+$/);
    for (const action of CLI_MANIFEST.actions) {
      expect(Object.keys(action).sort()).toEqual([
        'access', 'command', 'description', 'id', 'program', 'risk', 'runs',
      ]);
      const prefix = action.program === 'echo' ? 'echo.cli.' : 'echo.cli.code.';
      expect(action.id).toBe(prefix + action.command.replaceAll(' ', '.'));
    }
    const ids = CLI_MANIFEST.actions.map(action => action.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('states where each command runs, what it writes and how risky it is', () => {
    expect(idsWhere('runs', 'local', 'echo')).toEqual([
      'config get', 'config path', 'config set', 'deploy', 'logout', 'manifest',
    ]);
    expect(idsWhere('runs', 'service', 'echo-code')).toEqual(['memory sync']);
    expect(idsWhere('access', 'write', 'echo')).toEqual([
      'auth create-key', 'bots deploy', 'brain store', 'compose create', 'config set', 'deploy',
      'doctrine generate', 'forge create', 'init', 'login', 'logout', 'scrapers run', 'signup',
      'upgrade', 'webhooks create', 'webhooks delete', 'webhooks test', 'worker call',
    ]);
    expect(idsWhere('access', 'write', 'echo-code')).toEqual([
      'approve', 'chat', 'memory prepare', 'memory sync', 'prime', 'recover', 'reject', 'revert',
      'run',
    ]);
    expect(idsWhere('risk', 'high', 'echo')).toEqual([
      'auth create-key', 'bots deploy', 'deploy', 'signup', 'upgrade', 'vault',
      'webhooks delete', 'worker call',
    ]);
    expect(idsWhere('risk', 'high', 'echo-code')).toEqual(['approve', 'chat', 'prime', 'revert']);
    expect(idsWhere('risk', 'medium', 'echo')).toEqual([
      'auth list-keys', 'brain store', 'chat', 'compose create', 'config set',
      'doctrine generate', 'forge create', 'init', 'llm', 'login', 'logout', 'scrapers run',
      'webhooks create', 'webhooks test',
    ]);
    expect(idsWhere('risk', 'medium', 'echo-code')).toEqual([
      'memory prepare', 'memory sync', 'recover', 'reject', 'run',
    ]);
  });
});
