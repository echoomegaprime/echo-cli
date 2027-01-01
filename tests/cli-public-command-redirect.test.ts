import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const savedKey = ['saved', 'before'].join('-');

interface Seen { request: string; contentType?: string; body: string }
interface Loopback { server: Server; origin: string; seen: Seen[] }

/** Answers every public command successfully, except the paths listed in `redirects`. */
async function listen(name: string, redirects: Map<string, [number, string]>): Promise<Loopback> {
  const answers: Record<string, unknown> = {
    '/auth/signup': {
      api_key: `key-from-${name}`, tenant_id: 'tenant-test', plan: 'free', limits: { daily: 10 },
    },
    '/auth/plans': { plans: [] },
    '/auth/whoami': { tenant_id: 'tenant-test' },
    '/auth/checkout': { checkout_url: `https://${name}.example.test/pay`, amount_cents: 100 },
  };
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => { body += chunk; });
    req.on('end', () => {
      const path = req.url ?? '';
      seen.push({
        request: `${req.method} ${path}`, contentType: req.headers['content-type'], body,
      });
      const redirect = redirects.get(path);
      if (redirect) {
        res.writeHead(redirect[0], { Location: redirect[1] }).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: answers[path], error: null, meta: {} }));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

async function close(server: Server): Promise<void> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeAllConnections();
  await closed;
}

describe('signup, plans and upgrade redirects', () => {
  let root: string;
  let redirects: Map<string, [number, string]>;
  let gateway: Loopback;
  let other: Loopback;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-public-redirect-'));
    redirects = new Map();
    gateway = await listen('gateway', redirects);
    other = await listen('other', new Map());
  });

  afterEach(async () => {
    await Promise.all([close(gateway.server), close(other.server)]);
    rmSync(root, { recursive: true, force: true });
  });

  /** Not spawnSync: the servers of this process have to answer while the command runs. */
  async function runCli(args: string[]): Promise<{ code: number | null; stdout: string }> {
    const child = spawn(process.execPath, [
      '--import', import.meta.resolve('tsx'), entry, '--gateway', gateway.origin, ...args,
    ], {
      cwd: root,
      timeout: 15000,
      stdio: ['ignore', 'pipe', 'ignore'],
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
        ECHO_GATEWAY_URL: undefined,
      },
    });
    let stdout = '';
    child.stdout.on('data', (data) => { stdout += data; });
    const [code] = await once(child, 'close') as [number | null];
    return { code, stdout };
  }

  async function saveKey(): Promise<void> {
    expect((await runCli(['config', 'set', 'apiKey', savedKey])).code).toBe(0);
  }

  async function readKey(): Promise<string> {
    const { stdout } = await runCli(['config', 'path']);
    return JSON.parse(readFileSync(stdout.trim(), 'utf8')).apiKey;
  }

  const signup = ['signup', 'person@example.test', '--name', 'New User'];

  it.each([
    { args: signup, path: '/auth/signup', status: 307, sent: ['POST /auth/signup'] },
    { args: signup, path: '/auth/signup', status: 308, sent: ['POST /auth/signup'] },
    { args: ['plans'], path: '/auth/plans', status: 302, sent: ['GET /auth/plans'] },
    {
      args: ['upgrade', 'pro'],
      path: '/auth/checkout',
      status: 307,
      sent: ['GET /auth/whoami', 'POST /auth/checkout'],
    },
  ])('refuses a $status from $path to another origin', async ({ args, path, status, sent }) => {
    await saveKey();
    redirects.set(path, [status, `${other.origin}${path}`]);

    const { code } = await runCli(args);

    expect(other.seen).toEqual([]);
    expect(code).toBe(1);
    expect(gateway.seen.map(({ request }) => request)).toEqual(sent);
    expect(await readKey()).toBe(savedKey);
  }, 60000);

  it('signup without a redirect posts the email and name and saves the returned key', async () => {
    await saveKey();

    expect((await runCli(signup)).code).toBe(0);

    expect(gateway.seen).toHaveLength(1);
    expect(gateway.seen[0]).toMatchObject({
      request: 'POST /auth/signup', contentType: 'application/json',
    });
    expect(JSON.parse(gateway.seen[0].body)).toEqual({
      email: 'person@example.test', name: 'New User',
    });
    expect(await readKey()).toBe('key-from-gateway');
  }, 60000);

  it('plans and upgrade without a redirect succeed', async () => {
    await saveKey();

    expect((await runCli(['plans'])).code).toBe(0);
    expect((await runCli(['upgrade', 'pro'])).code).toBe(0);

    expect(gateway.seen.map(({ request }) => request)).toEqual([
      'GET /auth/plans', 'GET /auth/whoami', 'POST /auth/checkout',
    ]);
  }, 60000);
});
