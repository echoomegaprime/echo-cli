import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CLI_MANIFEST } from '../src/manifest.js';

const repository = fileURLToPath(new URL('..', import.meta.url));
const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const token = ['local', 'service', 'token'].join('-');
const apiKey = ['test', 'gateway', 'key'].join('-');
const optionKey = ['other', 'gateway', 'key'].join('-');

/** Any request ends the process at once, so no error handler can hide it. */
const NO_NETWORK = `
globalThis.fetch = () => {
  process.stderr.write('unexpected network request');
  process.exit(9);
};
`;

type Schema = Record<string, unknown>;
interface Row { id: string; target: string; input_schema: Schema; output_schema: Schema }
interface Served { id: string; input: Array<{ name: string; required: boolean }> }

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function hasType(name: unknown, value: unknown): boolean {
  if (name === 'null') return value === null;
  if (name === 'array') return Array.isArray(value);
  if (name === 'object') return isObject(value);
  if (name === 'integer') return Number.isInteger(value);
  return typeof value === name;
}

/** A JSON Schema check for the keywords the rows use; any other keyword is an error. */
function accepts(schema: Schema, value: unknown): boolean {
  return Object.entries(schema).every(([keyword, rule]) => {
    switch (keyword) {
      case 'type': return [rule].flat().some(name => hasType(name, value));
      case 'const': return value === rule;
      case 'enum': return (rule as unknown[]).includes(value);
      case 'not': return !accepts(rule as Schema, value);
      case 'pattern':
        return typeof value !== 'string' || new RegExp(rule as string, 'u').test(value);
      case 'minimum': return typeof value !== 'number' || value >= (rule as number);
      case 'maximum': return typeof value !== 'number' || value <= (rule as number);
      case 'minItems': return !Array.isArray(value) || value.length >= (rule as number);
      case 'items':
        return !Array.isArray(value) || value.every(item => accepts(rule as Schema, item));
      case 'required':
        return !isObject(value) || (rule as string[]).every(name => Object.hasOwn(value, name));
      case 'properties':
        return !isObject(value) || Object.entries(rule as Record<string, Schema>)
          .every(([name, field]) => !Object.hasOwn(value, name) || accepts(field, value[name]));
      case 'additionalProperties':
        return !isObject(value) || rule !== false || Object.keys(value)
          .every(name => Object.hasOwn(schema.properties as object, name));
      default: throw new Error(`unexpected keyword ${keyword}`);
    }
  });
}

/** One value per field name that every action with this field accepts. */
const VALID: Record<string, unknown> = {
  query: 'q', key: 'apiKey', task: 't', engineId: 'e', deploymentId: 'd', jobId: 'j',
  buildId: 'b', compoundId: 'c', limit: 5, sources: ['brain'], domain: 'tax', category: 'c',
  status: 'failed', period: 'week',
};

/** Every field of every action is tried with each of these. */
const VALUES: unknown[] = [
  '', ' ', ' ', '﻿', '\t\r\n ', '​', ' a ', '.', '..', '...', ' .', 'text',
  'apiKey', 'verbose', 'constructor', 'pending', 'Failed', 'today', ' today', 'year', 'brain',
  -1, 0, 1, 2, 1000, 1001, 1.5, '5', true, false, null, {}, { a: 1 },
  [], ['engines'], ['engines', 'knowledge', 'brain'], ['brain', 'brain'], ['web'],
  ['brain', 'web'], ['brain', 1], [null], [['brain']],
];

const WHOLE_BODIES = [
  'null', 'true', '5', '"text"', '[]', '[{}]', '{}', '{"extra":1}', '{"extra":null}',
  '{"__proto__":1}', '{"constructor":"a"}',
];

function bodiesFor({ input }: Served): string[] {
  const complete = Object.fromEntries(input.map(({ name }) => [name, VALID[name]]));
  const bodies: unknown[] = [complete, { ...complete, extra: 1 }];
  for (const { name } of input) {
    bodies.push({ ...complete, [name]: undefined }, { [name]: VALID[name] });
    for (const value of VALUES) bodies.push({ ...complete, [name]: value });
  }
  return [...WHOLE_BODIES, ...bodies.map(body => JSON.stringify(body))];
}

describe('echo capabilities', () => {
  let root: string;
  let service: ChildProcess | undefined;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-capabilities-'));
    writeFileSync(join(root, 'no-network.mjs'), NO_NETWORK);
    service = undefined;
  });

  afterEach(async () => {
    if (service && service.exitCode === null && service.signalCode === null) {
      const closed = once(service, 'close');
      service.kill();
      await closed;
    }
    rmSync(root, { recursive: true, force: true });
  });

  const environment = (env: Record<string, string | undefined>) => ({
    ...process.env,
    CI: '1',
    NO_COLOR: '1',
    HOME: root,
    USERPROFILE: root,
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_CACHE_HOME: join(root, 'cache'),
    APPDATA: join(root, 'appdata'),
    LOCALAPPDATA: join(root, 'localappdata'),
    ECHO_API_KEY: undefined,
    ECHO_SERVICE_TOKEN: undefined,
    ...env,
  });

  function runCli(args: string[], env: Record<string, string | undefined> = {}) {
    const preload = pathToFileURL(join(root, 'no-network.mjs')).href;
    return spawnSync(
      process.execPath,
      ['--import', 'tsx', '--import', preload, entry, ...args],
      { cwd: repository, encoding: 'utf8', timeout: 30000, env: environment(env) },
    );
  }

  function readRows(args: string[] = []): Row[] {
    const child = runCli(['capabilities', ...args]);
    expect(child.status, child.stderr).toBe(0);
    return JSON.parse(child.stdout);
  }

  /** A service whose gateway calls all fail with 502, so no accepted body leaves this computer. */
  function startService(): Promise<string> {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', entry, '--gateway', 'not an address', 'serve', '--port', '0'],
      {
        cwd: repository,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: environment({ ECHO_API_KEY: apiKey, ECHO_SERVICE_TOKEN: token }),
      },
    );
    service = child;
    return new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      child.stderr.on('data', data => { stderr += data; });
      child.stdout.on('data', data => {
        stdout += data;
        if (stdout.includes('\n')) resolve(JSON.parse(stdout).url);
      });
      child.on('error', reject);
      child.on('close', () => reject(new Error(`ended early: ${stderr}`)));
    });
  }

  async function call(url: string, init: RequestInit = {}) {
    const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}` } });
    return { status: response.status, body: await response.json() };
  }

  it('has one row per served action, and its schemas agree with the service', async () => {
    const url = await startService();
    const rows = readRows(['--base-url', url]);
    const served: Served[] = (await call(`${url}/v1/actions`)).body.data.actions;
    expect(served.length).toBeGreaterThan(0);
    expect(rows.map(row => row.id).sort()).toEqual(served.map(action => action.id).sort());
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length);
    expect(rows.map(row => row.id)).not.toContain('echo.cli.capabilities');

    for (const action of served) {
      const { id, input } = action;
      const row = rows.find(candidate => candidate.id === id)!;
      const { input_schema: inputSchema, output_schema: outputSchema, ...rest } = row;
      expect(rest).toEqual({
        id,
        handler_kind: 'http',
        target: `${url}/v1/actions/${id}`,
        method: 'POST',
        args_mode: 'json_body',
        required_scope: 'tier:0',
        danger_tier: 0,
        timeout_ms: 20000,
        health_status: 'unknown',
      });
      expect(inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
      expect(Object.keys(inputSchema.properties as object)).toEqual(input.map(({ name }) => name));
      expect(inputSchema.required ?? [])
        .toEqual(input.filter(field => field.required).map(({ name }) => name));

      const complete = Object.fromEntries(input.map(({ name }) => [name, VALID[name]]));
      expect(accepts(inputSchema, complete), id).toBe(true);
      for (const body of bodiesFor(action)) {
        const answer = await call(row.target, { method: 'POST', body });
        expect([200, 400, 502], `${id} ${body}`).toContain(answer.status);
        expect(accepts(inputSchema, JSON.parse(body)), `${id} ${body}`)
          .toBe(answer.status !== 400);
        if (answer.status === 200) {
          expect(accepts(outputSchema, answer.body), `${id} ${body}`).toBe(true);
        }
      }
    }
  }, 120000);

  it('describes the success answer of every action', () => {
    const data = {
      text: 'a', yes: true, number: 5, none: null, list: [], object: {},
      manifest: { manifestVersion: '1.0.0', actions: [] },
      wrongManifest: { manifestVersion: 1, actions: [] },
    };
    const allowed: Record<string, string[]> = {
      'echo.cli.config.path': ['text'],
      'echo.cli.config.get': ['text', 'yes', 'none', 'object', 'manifest', 'wrongManifest'],
      'echo.cli.manifest': ['manifest'],
    };
    for (const { id, output_schema: schema } of readRows()) {
      expect(schema).toMatchObject({ type: 'object', additionalProperties: false });
      expect([...schema.required as string[]].sort()).toEqual(['action', 'data', 'ok']);
      const fitting = Object.entries(data)
        .filter(([, value]) => accepts(schema, { ok: true, action: id, data: value }))
        .map(([name]) => name);
      expect(fitting, id).toEqual(allowed[id] ?? Object.keys(data));

      const good = { ok: true, action: id, data: data[(allowed[id]?.[0] ?? 'text') as 'text'] };
      expect(accepts(schema, good), id).toBe(true);
      for (const wrong of [
        { ...good, ok: false }, { ...good, action: 'other' }, { ...good, extra: 1 },
        { ok: true, action: id }, [good],
      ]) {
        expect(accepts(schema, wrong), `${id} ${JSON.stringify(wrong)}`).toBe(false);
      }
    }
  }, 40000);

  it('joins the base address and the path of the action', () => {
    const cases: Array<[string[], string]> = [
      [[], 'http://127.0.0.1:47320'],
      [['--base-url', 'http://localhost:5000/echo/'], 'http://localhost:5000/echo'],
      [['--base-url', 'http://localhost:5000//a//b//'], 'http://localhost:5000/a/b'],
      [['--base-url', 'https://service.example'], 'https://service.example'],
    ];
    for (const [args, base] of cases) {
      for (const { id, target } of readRows(args)) {
        expect(target).toBe(`${base}/v1/actions/${id}`);
      }
    }
  }, 130000);

  it('refuses a bad base address without repeating it', () => {
    const word = ['hidden', 'word'].join('-');
    for (const url of [
      '', ' ', word, `${word}:5000`, `ftp://${word}`, `http://${word}@localhost`,
      `http://:${word}@localhost`, `http://localhost/?${word}`, `http://localhost/#${word}`,
      `http://${word}/?`, `http://${word}/#`,
    ]) {
      const child = runCli(['capabilities', '--base-url', url]);
      expect(child.status, url).toBe(1);
      expect(child.stdout).toBe('');
      expect(child.stderr).toContain('base URL');
      expect(child.stderr).not.toContain(word);
    }
  }, 340000);

  it('needs no private input, never prints one and ignores --format', () => {
    const rows = readRows();
    for (const format of ['json', 'table', 'text']) {
      const child = runCli(
        ['--api-key', optionKey, '--format', format, 'capabilities'],
        { ECHO_API_KEY: apiKey, ECHO_SERVICE_TOKEN: token },
      );
      expect(child.status, child.stderr).toBe(0);
      expect(JSON.parse(child.stdout)).toEqual(rows);
      for (const secret of [token, apiKey, optionKey]) {
        expect(child.stdout + child.stderr).not.toContain(secret);
      }
    }
  }, 130000);

  it('is in the manifest as a read-only command of the service', () => {
    expect(CLI_MANIFEST.actions.find(action => action.id === 'echo.cli.capabilities'))
      .toMatchObject({
        program: 'echo', command: 'capabilities', access: 'read', risk: 'low', runs: 'service',
      });
  });
});
