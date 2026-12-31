import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLI_MANIFEST } from '../src/manifest.js';

const repository = fileURLToPath(new URL('..', import.meta.url));
const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const token = ['local', 'service', 'token'].join('-');
const wrongToken = ['other', 'service', 'token'].join('-');
const apiKey = ['test', 'gateway', 'key'].join('-');
const gatewayData = { list: [1, 'two', null], nested: { text: 'ok' } };

interface GatewayRequest { method: string; url: string; body?: unknown }
const get = (url: string): GatewayRequest => ({ method: 'GET', url });
const post = (url: string, body: unknown): GatewayRequest => ({ method: 'POST', url, body });
const worker = (name: string, path: string) =>
  post('/worker/call', { worker: name, path, method: 'GET' });

const TOOLS = 'echo-tool-discovery';
const BOTS = 'echo-bot-factory';
const SCRAPERS = 'echo-scraper-orchestrator';
const DASHBOARD = 'echo-sdk-dashboard';
const ALL_SOURCES = ['engines', 'knowledge', 'brain'];

/** Action, input and the one request the gateway must see. */
const GATEWAY_CALLS: Array<[string, object, GatewayRequest]> = [
  ['plans', {}, get('/auth/plans')],
  ['status', {}, get('/health')],
  ['engine.list', {}, get('/engine/domains')],
  ['engine.search', { query: 'a b' }, get('/engine/search?q=a+b&limit=10')],
  ['engine.info', { engineId: 'a/b' }, get('/engine/a%2Fb')],
  ['engine.status', {}, get('/engine/stats')],
  ['knowledge.search', { query: ' q ' }, post('/knowledge/search', { query: ' q ', limit: 5 })],
  ['knowledge.categories', {}, get('/knowledge/categories')],
  ['brain.search', { query: 'q' }, post('/brain/search', { query: 'q', limit: 10 })],
  ['brain.recall', { key: 'k' }, get('/brain/recall?key=k')],
  ['brain.stats', {}, get('/brain/stats')],
  ['doctrine.list', {}, get('/doctrine/list')],
  ['doctrine.list', { domain: 'tax' }, get('/doctrine/list?domain=tax')],
  ['doctrine.providers', {}, get('/doctrine/providers')],
  ['search', { query: 'q' }, post('/search', { query: 'q', sources: ALL_SOURCES, limit: 5 })],
  [
    'search', { query: 'q', sources: ['brain'], limit: 1000 },
    post('/search', { query: 'q', sources: ['brain'], limit: 1000 }),
  ],
  ['tools.search', { query: 'q' }, worker(TOOLS, '/search?q=q&limit=10')],
  [
    'tools.search', { query: 'q', category: 'c', limit: 3 },
    worker(TOOLS, '/search?q=q&limit=3&category=c'),
  ],
  ['tools.list', {}, worker(TOOLS, '/tools')],
  ['tools.list', { category: 'c' }, worker(TOOLS, '/tools?category=c')],
  ['tools.chains', {}, worker(TOOLS, '/chains')],
  ['tools.recommend', { task: 'a b' }, worker(TOOLS, '/recommend?task=a%20b')],
  ['tools.stats', {}, worker(TOOLS, '/stats')],
  ['bots.templates', {}, worker(BOTS, '/templates')],
  ['bots.list', {}, worker(BOTS, '/deployments')],
  ['bots.logs', { deploymentId: 'd1' }, worker(BOTS, '/deployments/d1/logs')],
  ['scrapers.templates', {}, worker(SCRAPERS, '/templates')],
  ['scrapers.jobs', {}, worker(SCRAPERS, '/jobs')],
  ['scrapers.jobs', { status: 'pending' }, worker(SCRAPERS, '/jobs?status=pending')],
  ['scrapers.jobs', { status: 'running' }, worker(SCRAPERS, '/jobs?status=running')],
  ['scrapers.jobs', { status: 'completed' }, worker(SCRAPERS, '/jobs?status=completed')],
  ['scrapers.jobs', { status: 'failed' }, worker(SCRAPERS, '/jobs?status=failed')],
  ['scrapers.results', { jobId: 'j1' }, worker(SCRAPERS, '/jobs/j1/results')],
  ['dashboard.usage', {}, worker(DASHBOARD, '/usage?period=today')],
  ['dashboard.usage', { period: 'today' }, worker(DASHBOARD, '/usage?period=today')],
  ['dashboard.usage', { period: 'week' }, worker(DASHBOARD, '/usage?period=week')],
  ['dashboard.usage', { period: 'month' }, worker(DASHBOARD, '/usage?period=month')],
  ['dashboard.tenants', {}, worker(DASHBOARD, '/tenants')],
  ['dashboard.audit', {}, worker(DASHBOARD, '/audit?limit=50')],
  ['worker.list', {}, worker('echo-service-registry', '/services')],
  ['forge.status', { buildId: 'b1' }, get('/forge/status?build_id=b1')],
  ['forge.list', {}, get('/forge/builds')],
  ['agi.status', {}, get('/agi/status')],
  ['agi.history', {}, get('/agi/learning-history?limit=20')],
  ['compose.list', {}, get('/compose/list')],
  ['compose.info', { compoundId: 'c1' }, get('/compose/info?id=c1')],
  ['webhooks.list', {}, get('/webhooks')],
  ['usage', {}, get('/auth/usage')],
  ['whoami', {}, get('/auth/whoami')],
];
const LOCAL_ACTIONS = ['config.get', 'config.path', 'manifest'];
const OFFERED = [...new Set([...LOCAL_ACTIONS, ...GATEWAY_CALLS.map(([name]) => name)])]
  .map(name => `echo.cli.${name}`);

/** Action, body and the field the error must name. */
const WRONG_VALUES: Array<[string, unknown, string | undefined]> = [
  ['engine.search', { query: ' ' }, 'query'],
  ['engine.search', { query: null }, 'query'],
  ['engine.search', { query: 5 }, 'query'],
  ['engine.search', { query: 'q', limit: 0 }, 'limit'],
  ['engine.search', { query: 'q', limit: 1001 }, 'limit'],
  ['engine.search', { query: 'q', limit: 1.5 }, 'limit'],
  ['engine.search', { query: 'q', limit: '5' }, 'limit'],
  ['engine.search', { query: 'q', extra: 1 }, 'extra'],
  ['engine.info', { engineId: '.' }, 'engineId'],
  ['engine.info', { engineId: '..' }, 'engineId'],
  ['search', { query: 'q', sources: [] }, 'sources'],
  ['search', { query: 'q', sources: ['web'] }, 'sources'],
  ['search', { query: 'q', sources: 'brain' }, 'sources'],
  ['doctrine.list', { domain: '' }, 'domain'],
  ['scrapers.jobs', { status: 'anything' }, 'status'],
  ['scrapers.jobs', { status: 'Failed' }, 'status'],
  ['scrapers.jobs', { status: null }, 'status'],
  ['dashboard.usage', { period: 'year' }, 'period'],
  ['dashboard.usage', { period: ' today' }, 'period'],
  ['dashboard.usage', { period: null }, 'period'],
  ['config.get', { key: 'constructor' }, 'key'],
  ['status', { extra: 1 }, 'extra'],
  ['status', '{"__proto__":1}', '__proto__'],
  ['status', 'null', undefined],
  ['status', '[]', undefined],
  ['status', '{', undefined],
];

interface Service { url: string; child: ChildProcess; output: { stdout: string; stderr: string } }

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}
const succeed = (res: ServerResponse) =>
  sendJson(res, 200, { success: true, data: gatewayData, error: null, meta: {} });

async function call(url: string, init: RequestInit = {}) {
  const response = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...init.headers },
  });
  expect(response.headers.get('content-type')).toBe('application/json');
  return { status: response.status, body: await response.json() };
}

function act(service: Service, name: string, body?: unknown) {
  return call(`${service.url}/v1/actions/echo.cli.${name}`, {
    method: 'POST',
    body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body),
  });
}

/** A request fetch cannot make: any header, and a body that may stay unfinished. */
function rawCall(url: string, headers: Record<string, string>, part = '') {
  return new Promise<{ status?: number; body: unknown }>((resolve, reject) => {
    const outgoing = request(url, { method: 'POST', headers }, response => {
      let text = '';
      response.on('data', chunk => { text += chunk; });
      response.on('end', () => {
        outgoing.destroy();
        resolve({ status: response.statusCode, body: JSON.parse(text) });
      });
    });
    outgoing.on('error', reject);
    if (part) outgoing.write(part);
    else outgoing.end();
  });
}

const failure = (code: string, detail: object = {}) =>
  ({ ok: false, error: { code, message: expect.any(String), ...detail } });

describe('echo serve', () => {
  let root: string;
  let gateway: Server;
  let gatewayUrl: string;
  let seen: Array<GatewayRequest & { key?: unknown }>;
  let reply: (res: ServerResponse) => void;
  let services: Service[];

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-serve-'));
    seen = [];
    reply = succeed;
    services = [];
    gateway = createServer(async (req, res) => {
      let text = '';
      for await (const chunk of req) text += chunk;
      seen.push({
        method: req.method!,
        url: req.url!,
        ...(text ? { body: JSON.parse(text) } : {}),
        key: req.headers['x-echo-api-key'],
      });
      reply(res);
    });
    gateway.listen(0, '127.0.0.1');
    await once(gateway, 'listening');
    gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    for (const { child } of services) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    gateway.closeAllConnections();
    await new Promise(done => gateway.close(done));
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
    ECHO_API_KEY: apiKey,
    ECHO_GATEWAY_URL: gatewayUrl,
    ECHO_SERVICE_TOKEN: token,
    ...env,
  });

  function runCli(args: string[], env: Record<string, string | undefined> = {}) {
    return spawnSync(process.execPath, ['--import', 'tsx', entry, ...args], {
      cwd: repository, encoding: 'utf8', timeout: 20000, env: environment(env),
    });
  }

  function start(
    args: string[] = [], env: Record<string, string | undefined> = {},
  ): Promise<Service> {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', entry, ...args, 'serve', '--port', '0'],
      { cwd: repository, stdio: ['ignore', 'pipe', 'pipe'], env: environment(env) },
    );
    const service: Service = { url: '', child, output: { stdout: '', stderr: '' } };
    services.push(service);
    return new Promise((resolve, reject) => {
      child.stderr.on('data', data => { service.output.stderr += data; });
      child.stdout.on('data', data => {
        service.output.stdout += data;
        if (service.url || !service.output.stdout.includes('\n')) return;
        service.url = JSON.parse(service.output.stdout).url;
        resolve(service);
      });
      child.on('error', reject);
      child.on('close', () => reject(new Error(`ended early: ${service.output.stderr}`)));
    });
  }

  it('lists the offered actions and makes the gateway request of every command', async () => {
    const service = await start(['--format', 'table']);
    expect(service.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const { status, body } = await call(`${service.url}/v1/actions`);
    expect(status).toBe(200);
    const { actions } = body.data;
    expect(body).toEqual({ ok: true, data: { actions } });
    expect(actions.map((action: { id: string }) => action.id).sort()).toEqual(OFFERED.sort());
    for (const { id, command, description, input } of actions) {
      expect(CLI_MANIFEST.actions.find(action => action.id === id))
        .toMatchObject({ command, description });
      const needed = input.find((field: { required: boolean }) => field.required);
      if (!needed) continue;
      expect(await act(service, id.replace('echo.cli.', ''))).toEqual({
        status: 400, body: failure('missing_input', { field: needed.name }),
      });
    }
    expect(actions.find((action: { id: string }) => action.id === 'echo.cli.search').input)
      .toEqual([
        { name: 'query', required: true },
        { name: 'sources', required: false },
        { name: 'limit', required: false },
      ]);
    expect(seen).toEqual([]);

    for (const [name, input, expected] of GATEWAY_CALLS) {
      seen = [];
      expect(await act(service, name, input), name).toEqual({
        status: 200, body: { ok: true, action: `echo.cli.${name}`, data: gatewayData },
      });
      expect(seen, name).toEqual([{ ...expected, key: name === 'plans' ? undefined : apiKey }]);
    }

    reply = res => sendJson(res, 200, { success: true });
    expect((await act(service, 'status')).body)
      .toEqual({ ok: true, action: 'echo.cli.status', data: null });
    expect(service.output.stdout)
      .toBe(`${JSON.stringify({ event: 'listening', url: service.url })}\n`);
  }, 60000);

  it('refuses wrong input before any gateway request', async () => {
    const service = await start();
    for (const [name, body, field] of WRONG_VALUES) {
      expect(await act(service, name, body), `${name} ${JSON.stringify(body)}`).toEqual({
        status: 400, body: failure('invalid_input', field === undefined ? {} : { field }),
      });
    }
    expect(await act(service, 'status', ' '.repeat(65537)))
      .toEqual({ status: 413, body: failure('body_too_large') });
    expect(await act(service, 'status', ' '.repeat(65536)))
      .toEqual({ status: 400, body: failure('invalid_input') });
    expect(seen).toEqual([]);
  }, 60000);

  it('asks for the token before any other check and never prints a secret', async () => {
    const service = await start();
    const refused = { status: 401, body: failure('unauthorized') };
    const headers = ['', token, `Bearer ${wrongToken}`, `Basic ${token}`, `Bearer  ${token}`];
    const paths = ['/v1/actions', '/v1/actions/echo.cli.status', '/v1/actions/none', '/other'];
    for (const Authorization of headers) {
      for (const path of paths) {
        const init = { method: 'POST', body: '{', headers: { Authorization } };
        expect(await call(service.url + path, init), path).toEqual(refused);
      }
    }
    const inAddress = `${service.url}/v1/actions?token=${token}&key=${apiKey}`;
    expect(await call(inAddress, { headers: { Authorization: '' } })).toEqual(refused);
    expect(await call(`${inAddress}&long=${'x'.repeat(20000)}`)).toEqual(refused);
    expect(await rawCall(service.url, { Expect: 'something' })).toEqual(refused);
    expect((await call(inAddress)).status).toBe(200);
    expect(seen).toEqual([]);

    await expect(fetch(service.url.replace('127.0.0.1', '127.0.0.2'))).rejects.toThrow();
    const printed = service.output.stdout + service.output.stderr;
    for (const secret of [token, wrongToken, apiKey]) expect(printed).not.toContain(secret);
  }, 60000);

  it('refuses other paths, methods and every action that is not offered', async () => {
    const service = await start();
    const names = CLI_MANIFEST.actions.map(action => action.id).filter(id => !OFFERED.includes(id));
    for (const id of ['echo.cli.serve', 'echo.cli.vault', 'echo.cli.brain.store']) {
      expect(names).toContain(id);
    }
    names.push('constructor', '__proto__', 'status', 'echo.cli.constructor', '%E0%A4%A', '%');
    for (const name of names) {
      expect(await call(`${service.url}/v1/actions/${name}`, { method: 'POST' }), name)
        .toEqual({ status: 404, body: failure('unknown_action') });
    }
    for (const path of ['/', '/v1', '/v1/other']) {
      expect(await call(service.url + path))
        .toEqual({ status: 404, body: failure('not_found') });
    }
    const notAllowed = { status: 405, body: failure('method_not_allowed') };
    expect(await call(`${service.url}/v1/actions`, { method: 'POST' })).toEqual(notAllowed);
    expect(await call(`${service.url}/v1/actions/echo.cli.status`)).toEqual(notAllowed);
    expect(seen).toEqual([]);
  }, 60000);

  it('reports gateway failures without the text of the gateway', async () => {
    const service = await start();
    const refuse = (status: number, code: string) => (res: ServerResponse) =>
      sendJson(res, status, { success: false, error: { message: 'private text', code } });
    const failures: Array<[number, (res: ServerResponse) => void]> = [
      [403, refuse(403, 'FORBIDDEN')],
      [500, refuse(500, 'TIMEOUT')],
      [200, res => { res.end('private text'); }],
      [0, res => { res.destroy(); }],
    ];
    for (const [upstreamStatus, answer] of failures) {
      reply = answer;
      const result = await act(service, 'status');
      expect(result).toEqual({
        status: 502, body: failure('upstream_error', { upstreamStatus }),
      });
      expect(JSON.stringify(result.body)).not.toContain('private text');
    }
  }, 60000);

  it('starts with an invalid gateway address and answers upstream_error', async () => {
    const service = await start(['--gateway', 'not an address']);
    for (const name of ['status', 'plans']) {
      expect(await act(service, name)).toEqual({
        status: 502, body: failure('upstream_error', { upstreamStatus: 0 }),
      });
    }
    expect((await act(service, 'config.path')).status).toBe(200);
  }, 60000);

  it('ends a silent gateway and an unfinished body at the time limit', async () => {
    // The option belongs to serve, so it follows the command name.
    const child = await start(['serve', '--time-limit', '1000']);
    reply = () => { /* never answers */ };
    const late = { status: 504, body: failure('time_limit') };
    expect(await act(child, 'status')).toEqual(late);
    const headers = { Authorization: `Bearer ${token}`, 'Content-Length': '10' };
    expect(await rawCall(`${child.url}/v1/actions/echo.cli.engine.list`, headers, '{'))
      .toEqual(late);
    expect(seen.map(({ url }) => url)).toEqual(['/health']);
    expect((await act(child, 'config.path')).status).toBe(200);
  }, 60000);

  it('works without an API key and reads the settings at the time of the call', async () => {
    const service = await start([], { ECHO_API_KEY: undefined });
    for (const [name, input] of GATEWAY_CALLS) {
      if (name === 'plans') continue;
      expect(await act(service, name, input), name)
        .toEqual({ status: 503, body: failure('not_configured') });
    }
    expect(seen).toEqual([]);
    expect((await act(service, 'plans')).body.data).toEqual(gatewayData);
    expect((await act(service, 'manifest')).body.data).toEqual(CLI_MANIFEST);
    expect((await act(service, 'config.path')).body.data).toContain(root);
    expect((await act(service, 'config.get', { key: 'apiKey' })).body.data).toBe('(not set)');

    expect(runCli(['config', 'set', 'apiKey', apiKey]).status).toBe(0);
    const masked = `***${apiKey.slice(-6)}`;
    expect((await act(service, 'config.get', { key: 'apiKey' })).body.data).toBe(masked);
    expect((await act(service, 'config.get')).body.data)
      .toMatchObject({ apiKey: masked, defaultDomain: 'general', verbose: false });
    expect((await act(service, 'status')).body.data).toEqual(gatewayData);
    expect(seen.at(-1)).toEqual({ ...get('/health'), key: apiKey });
  }, 60000);

  it('exits with code 1 for a bad token, a bad option or a port in use', () => {
    const short = ['short', 'token'].join('-');
    for (const value of [undefined, short]) {
      const child = runCli(['serve', '--port', '0'], { ECHO_SERVICE_TOKEN: value });
      expect(child.status).toBe(1);
      expect(child.stdout).toBe('');
      expect(child.stderr).toContain('ECHO_SERVICE_TOKEN');
      expect(child.stderr).not.toContain(short);
    }
    const usedPort = new URL(gatewayUrl).port;
    for (const options of [
      ['--port', '65536'], ['--port', '1.5'], ['--port', '-1'], ['--port', usedPort],
      ['--port', '0', '--time-limit', '0'], ['--port', '0', '--time-limit', '30001'],
    ]) {
      const child = runCli(['serve', ...options]);
      expect(child.status, options.join(' ')).toBe(1);
      expect(child.stdout).toBe('');
      expect(child.stderr).not.toBe('');
    }
  }, 180000);
});
