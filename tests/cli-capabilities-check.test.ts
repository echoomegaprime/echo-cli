import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLI_MANIFEST } from '../src/manifest.js';

const repository = fileURLToPath(new URL('..', import.meta.url));
const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const token = ['local', 'service', 'token'].join('-');
const apiKey = ['test', 'gateway', 'key'].join('-');
const exampleWord = ['hidden', 'example', 'word'].join('-');
const answerWord = ['hidden', 'answer', 'word'].join('-');

const REFUSALS = ['no_token', 'wrong_token', 'unknown_action', 'missing_field', 'unknown_field'];
const LOCAL_ACTIONS = ['echo.cli.config.get', 'echo.cli.config.path', 'echo.cli.manifest'];

interface Row {
  id: string;
  target: string;
  input_schema: { properties: object; required: string[] };
}
interface Call { path: string; authorization?: string; body: Record<string, unknown> }
type Reply = (res: ServerResponse) => void;

const json = (status: number, body: unknown): Reply => res => {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
};
const refuse = (status: number, code: string, field?: string): Reply =>
  json(status, { ok: false, error: { code, message: answerWord, field } });
const dropped: Reply = res => { res.destroy(); };
const unfinished: Reply = res => {
  res.writeHead(200, { 'content-type': 'application/json' }).write('{"ok":true,');
};
const success = (id: string, data: unknown, extra: object = {}): Reply =>
  json(200, { ok: true, action: id, data, ...extra });

const failed = (reason: string, status?: number) =>
  ({ result: 'failed', reason, ...(status === undefined ? {} : { status }) });

const LOCAL_DATA: Record<string, unknown> = {
  'echo.cli.config.get': answerWord,
  'echo.cli.config.path': answerWord,
  'echo.cli.manifest': { manifestVersion: '1.0.0', actions: [] },
};

describe('echo capabilities check', () => {
  let root: string;
  let servers: Server[];
  let children: ChildProcess[];
  let rows: Row[];
  let seen: Call[];
  /** Replaces the right answer, by action id or by the name of the refusal. */
  let faults: Record<string, Reply>;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-capabilities-check-'));
    servers = [];
    children = [];
    rows = [];
    seen = [];
    faults = {};
  });

  afterEach(async () => {
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise(done => server.close(done));
    }
    rmSync(root, { recursive: true, force: true });
  });

  function spawnCli(args: string[], env: Record<string, string | undefined>) {
    const child = spawn(process.execPath, ['--import', 'tsx', entry, ...args], {
      cwd: repository,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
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
      },
    });
    children.push(child);
    return child;
  }

  /** Not spawnSync: the servers of this process have to answer while the command runs. */
  async function runCli(
    args: string[], env: Record<string, string | undefined> = { ECHO_SERVICE_TOKEN: token },
  ) {
    const child = spawnCli(args, env);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    const [status] = await once(child, 'close');
    return { status, stdout, stderr };
  }

  async function listen(listener: RequestListener): Promise<string> {
    const server = createServer(listener);
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  /** The real service with a gateway on this computer. */
  function startServe(gatewayUrl: string): Promise<string> {
    const child = spawnCli(['serve', '--port', '0'], {
      ECHO_API_KEY: apiKey, ECHO_GATEWAY_URL: gatewayUrl, ECHO_SERVICE_TOKEN: token,
    });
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

  /** What a correct service answers, with the name its fault is listed under. */
  function correctAnswer({ path, authorization, body }: Call): [string, Reply] {
    if (authorization === undefined) return ['no_token', refuse(401, 'unauthorized')];
    if (authorization !== `Bearer ${token}`) return ['wrong_token', refuse(401, 'unauthorized')];
    const row = rows.find(({ id }) => path === `/v1/actions/${id}`);
    if (!row) return ['unknown_action', refuse(404, 'unknown_action')];
    const { properties, required } = row.input_schema;
    const missing = required.find(name => !Object.hasOwn(body, name));
    if (missing) return ['missing_field', refuse(400, 'missing_input', missing)];
    const extra = Object.keys(body).find(name => !Object.hasOwn(properties, name));
    if (extra) return ['unknown_field', refuse(400, 'invalid_input', extra)];
    return [row.id, success(row.id, LOCAL_DATA[row.id] ?? null)];
  }

  /** A service of this test that answers correctly except for the faults. */
  async function startFakeService(): Promise<string> {
    const url = await listen(async (req, res) => {
      let text = '';
      for await (const chunk of req) text += chunk;
      const { authorization } = req.headers;
      const call = { path: `${req.method} ${req.url}`, authorization, body: JSON.parse(text) };
      seen.push(call);
      const [name, reply] = correctAnswer({ ...call, path: req.url! });
      (faults[name] ?? reply)(res);
    });
    rows = await readRows(url);
    return url;
  }

  async function readRows(url: string): Promise<Row[]> {
    const { status, stdout, stderr } = await runCli(['capabilities', '--base-url', url], {});
    expect(status, stderr).toBe(0);
    return JSON.parse(stdout);
  }

  function writeExamples(content: unknown): string {
    const file = join(root, 'examples.json');
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
  }

  /** One example for every action that has required fields. */
  const neededExamples = () => Object.fromEntries(rows
    .filter(row => row.input_schema.required.length > 0)
    .map(row => [
      row.id, Object.fromEntries(row.input_schema.required.map(name => [name, exampleWord])),
    ]));

  const check = (url: string, ...args: string[]) =>
    runCli(['--format', 'table', 'capabilities', 'check', '--base-url', url, ...args]);

  function expectNothingPrivate({ stdout, stderr }: { stdout: string; stderr: string }) {
    for (const word of [token, apiKey, exampleWord, answerWord]) {
      expect(stdout + stderr).not.toContain(word);
    }
  }

  it('passes with echo serve, and no refusal reaches the gateway', async () => {
    let gatewayCalls = 0;
    const gatewayUrl = await listen((_req, res) => {
      gatewayCalls += 1;
      json(200, { success: true, data: { text: answerWord }, error: null, meta: {} })(res);
    });
    const url = await startServe(gatewayUrl);
    rows = await readRows(url);
    expect(gatewayCalls).toBe(0);

    const result = await check(url, '--examples', writeExamples(neededExamples()));
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toEqual({
      ok: true,
      counts: { passed: rows.length, failed: 0, not_tried: 0 },
      actions: rows.map(({ id }) => ({ id, result: 'passed' })),
      refusals: REFUSALS.map(name => ({ name, result: 'passed' })),
    });
    expect(gatewayCalls).toBe(rows.length - LOCAL_ACTIONS.length);
    expectNothingPrivate(result);
  }, 90000);

  it('reports every wrong answer and every action without an example', async () => {
    const url = await startFakeService();
    expect(seen).toEqual([]);
    const wrong: Record<string, [Reply, object]> = {
      'echo.cli.config.get': [success('echo.cli.config.get', 5), failed('wrong_answer', 200)],
      'echo.cli.config.path': [
        success('echo.cli.config.path', 'text', { [answerWord]: 1 }), failed('wrong_answer', 200),
      ],
      'echo.cli.manifest': [
        success('echo.cli.manifest', { actions: [] }), failed('wrong_answer', 200),
      ],
      'echo.cli.status': [dropped, failed('no_answer')],
      'echo.cli.engine.list': [unfinished, failed('no_answer')],
      'echo.cli.engine.status': [refuse(500, answerWord), failed('wrong_status', 500)],
      'echo.cli.knowledge.categories': [
        res => { res.end(answerWord); }, failed('wrong_answer', 200),
      ],
      'echo.cli.brain.stats': [
        success('echo.cli.brain.stats', null, { ok: false }), failed('wrong_answer', 200),
      ],
      'echo.cli.doctrine.providers': [success(answerWord, null), failed('wrong_answer', 200)],
      'echo.cli.tools.chains': [
        json(200, { ok: true, action: 'echo.cli.tools.chains' }), failed('wrong_answer', 200),
      ],
      'echo.cli.plans': [
        res => { res.writeHead(302, { location: '/elsewhere' }).end(); },
        failed('wrong_status', 302),
      ],
    };
    faults = Object.fromEntries(Object.entries(wrong).map(([id, [reply]]) => [id, reply]));

    const result = await check(url);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe('');
    const tried = rows.filter(row => row.input_schema.required.length === 0);
    const failures = Object.keys(wrong).length;
    expect(JSON.parse(result.stdout)).toEqual({
      ok: false,
      counts: {
        passed: tried.length - failures,
        failed: failures,
        not_tried: rows.length - tried.length,
      },
      actions: rows.map(row => ({
        id: row.id,
        ...(tried.includes(row)
          ? wrong[row.id]?.[1] ?? { result: 'passed' }
          : { result: 'not_tried', reason: 'no_example' }),
      })),
      refusals: REFUSALS.map(name => ({ name, result: 'passed' })),
    });
    expectNothingPrivate(result);

    expect(seen.slice(0, -5)).toEqual(tried.map(({ id }) => ({
      path: `POST /v1/actions/${id}`, authorization: `Bearer ${token}`, body: {},
    })));
    const [noToken, wrongToken, ...others] = seen.slice(-5);
    expect(noToken.authorization).toBeUndefined();
    expect(wrongToken.authorization).toMatch(/^Bearer \S+$/);
    expect(wrongToken.authorization).not.toContain(token);
    for (const call of others) expect(call.authorization).toBe(`Bearer ${token}`);
  }, 90000);

  it('fails for a wrong refusal even when every action passed', async () => {
    const url = await startFakeService();
    faults = {
      no_token: refuse(403, 'unauthorized'),
      wrong_token: refuse(401, answerWord),
      unknown_action: json(404, { ok: true, error: { code: 'unknown_action' } }),
      missing_field: refuse(400, 'missing_input', answerWord),
      unknown_field: dropped,
    };
    const examples = { ...neededExamples(), 'echo.cli.config.get': { key: exampleWord } };
    const result = await check(url, '--examples', writeExamples(examples));
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual({
      ok: false,
      counts: { passed: rows.length, failed: 0, not_tried: 0 },
      actions: rows.map(({ id }) => ({ id, result: 'passed' })),
      refusals: [
        { name: 'no_token', ...failed('wrong_status', 403) },
        { name: 'wrong_token', ...failed('wrong_answer', 401) },
        { name: 'unknown_action', ...failed('wrong_answer', 404) },
        { name: 'missing_field', ...failed('wrong_answer', 400) },
        { name: 'unknown_field', ...failed('no_answer') },
      ],
    });
    expect(seen.slice(0, -5).map(({ body }) => body))
      .toEqual(rows.map(({ id }) => (examples as Record<string, object>)[id] ?? {}));
    expectNothingPrivate(result);
  }, 60000);

  it('sends no request when the token, the address or the examples are bad', async () => {
    const url = await startFakeService();
    const short = ['short', 'token'].join('-');
    for (const value of [undefined, short]) {
      const args = ['capabilities', 'check', '--base-url', url];
      const result = await runCli(args, { ECHO_SERVICE_TOKEN: value });
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('ECHO_SERVICE_TOKEN');
      expect(result.stderr).not.toContain(short);
    }

    const badAddress = await check(`${url}/?${answerWord}`);
    expect(badAddress).toMatchObject({ status: 1, stdout: '' });
    expect(badAddress.stderr).toContain('base URL');
    expectNothingPrivate(badAddress);

    const missing = await check(url, '--examples', join(root, 'missing.json'));
    expect(missing).toMatchObject({ status: 1, stdout: '' });
    expect(missing.stderr).not.toBe('');
    for (const content of [
      exampleWord, `{"${exampleWord}`, [exampleWord], 'null',
      { [exampleWord]: {} }, { 'echo.cli.vault': {} },
      { 'echo.cli.status': exampleWord }, { 'echo.cli.status': [exampleWord] },
    ]) {
      const result = await check(url, '--examples', writeExamples(content));
      expect(result, JSON.stringify(content)).toMatchObject({ status: 1, stdout: '' });
      expect(result.stderr).not.toBe('');
      expectNothingPrivate(result);
    }
    expect(seen).toEqual([]);
  }, 120000);

  it('is in the manifest directly after echo capabilities', () => {
    const ids = CLI_MANIFEST.actions.map(action => action.id);
    const index = ids.indexOf('echo.cli.capabilities.check');
    expect(ids[index - 1]).toBe('echo.cli.capabilities');
    expect(CLI_MANIFEST.actions[index]).toMatchObject({
      program: 'echo', command: 'capabilities check', access: 'read', runs: 'service', risk: 'low',
    });
  });
});
