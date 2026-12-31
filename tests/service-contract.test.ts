import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLI_MANIFEST } from '../src/manifest.js';
import { listActions, SERVICE_ERRORS } from '../src/service.js';

// The real store would read the configuration of the user who runs the tests.
vi.mock('conf', () => ({ default: class MockConf {} }));

const repository = fileURLToPath(new URL('..', import.meta.url));
const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const token = ['local', 'service', 'token'].join('-');
const wrongToken = ['other', 'service', 'token'].join('-');
const apiKey = ['test', 'gateway', 'key'].join('-');

interface Call {
  method?: string;
  path: string;
  sentToken?: string;
  body?: string;
  /** Announces more body than it sends and never ends the request. */
  unfinished?: boolean;
}

function send(url: string, { method = 'POST', path, sentToken = token, body, unfinished }: Call) {
  return new Promise<{ status?: number; body: unknown }>((resolve, reject) => {
    const headers = {
      Authorization: `Bearer ${sentToken}`,
      ...(unfinished ? { 'Content-Length': '10' } : {}),
    };
    const outgoing = request(url + path, { method, headers }, response => {
      let text = '';
      response.on('data', chunk => { text += chunk; });
      response.on('end', () => {
        outgoing.destroy();
        resolve({ status: response.statusCode, body: JSON.parse(text) });
      });
    });
    outgoing.on('error', reject);
    if (unfinished) outgoing.write('{');
    else outgoing.end(body);
  });
}

const action = (name: string) => `/v1/actions/echo.cli.${name}`;

type Refused = [keyof typeof SERVICE_ERRORS, Call];
/** Sent to a service with an API key and an unusable gateway address. */
const REFUSED: Refused[] = [
  ['unauthorized', { method: 'GET', path: '/v1/actions', sentToken: wrongToken }],
  ['unauthorized', { method: 'GET', path: `/${'x'.repeat(20000)}` }],
  ['method_not_allowed', { path: '/v1/actions' }],
  ['not_found', { method: 'GET', path: '/other' }],
  ['unknown_action', { path: action('none') }],
  ['invalid_input', { path: action('manifest'), body: '{' }],
  ['invalid_input', { path: action('manifest'), body: '[]' }],
  ['invalid_input', { path: action('manifest'), body: '{"extra":1}' }],
  ['invalid_input', { path: action('config.get'), body: '{"key":1}' }],
  ['missing_input', { path: action('engine.search') }],
  ['body_too_large', { path: action('manifest'), body: ' '.repeat(65537) }],
  ['upstream_error', { path: action('status') }],
];
/** Sent to a service without an API key and with a short time limit. */
const REFUSED_WITHOUT_KEY: Refused[] = [
  ['not_configured', { path: action('status') }],
  ['time_limit', { path: action('manifest'), unfinished: true }],
];

describe('service contract', () => {
  let root: string;
  let children: ChildProcess[];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-contract-'));
    children = [];
  });

  afterEach(async () => {
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    rmSync(root, { recursive: true, force: true });
  });

  /** Starts echo serve with a gateway address no request can be sent to; the result is its URL. */
  function start(key: string | undefined, options: string[] = []): Promise<string> {
    const child = spawn(
      process.execPath,
      [
        '--import', 'tsx', entry, '--gateway', 'not an address',
        'serve', '--port', '0', ...options,
      ],
      {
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
          ECHO_API_KEY: key,
          ECHO_SERVICE_TOKEN: token,
        },
      },
    );
    children.push(child);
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

  async function expectRefusals(url: string, refused: Refused[]) {
    for (const [code, call] of refused) {
      expect(await send(url, call), code).toMatchObject({
        status: SERVICE_ERRORS[code],
        body: { ok: false, error: { code, message: expect.any(String) } },
      });
    }
  }

  it('exports every error code with its status', () => {
    expect(SERVICE_ERRORS).toEqual({
      unauthorized: 401,
      method_not_allowed: 405,
      time_limit: 504,
      body_too_large: 413,
      invalid_input: 400,
      missing_input: 400,
      not_found: 404,
      unknown_action: 404,
      not_configured: 503,
      upstream_error: 502,
    });
  });

  it('exports the action list in the order of the manifest', () => {
    const actions = listActions();
    const ids = actions.map(({ id }) => id);
    expect(ids).toEqual(CLI_MANIFEST.actions.map(({ id }) => id).filter(id => ids.includes(id)));
    for (const listed of actions) {
      expect(listed).toEqual({
        id: expect.any(String),
        command: expect.any(String),
        description: expect.any(String),
        input: listed.input.map(() => ({
          name: expect.any(String), required: expect.any(Boolean),
        })),
      });
    }
    expect(actions.find(({ id }) => id === 'echo.cli.status')?.input).toEqual([]);
    expect(actions.find(({ id }) => id === 'echo.cli.engine.search')?.input).toEqual([
      { name: 'query', required: true },
      { name: 'limit', required: false },
    ]);
  });

  it('answers with the exported action list and the exported statuses', async () => {
    const url = await start(apiKey);
    expect(await send(url, { method: 'GET', path: '/v1/actions' })).toEqual({
      status: 200, body: { ok: true, data: { actions: listActions() } },
    });
    await expectRefusals(url, REFUSED);
    await expectRefusals(await start(undefined, ['--time-limit', '1000']), REFUSED_WITHOUT_KEY);

    const seen = new Set([...REFUSED, ...REFUSED_WITHOUT_KEY].map(([code]) => code));
    expect([...seen].sort()).toEqual(Object.keys(SERVICE_ERRORS).sort());
  }, 60000);
});
