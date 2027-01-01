import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('..', import.meta.url));
const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const token = ['local', 'service', 'token'].join('-');
const fileToken = ['token', 'from', 'the', 'file'].join('-');
const apiKey = ['test', 'gateway', 'key'].join('-');
const signals = ['SIGTERM', 'SIGINT'] as const;

/** Windows has no signals between processes, so there a message raises the event in the child. */
const onWindows = process.platform === 'win32';
const RAISE_SIGNALS = 'data:text/javascript,process.on("message",name=>process.emit(name))';

const HEALTH = 'GET /v1/health HTTP/1.1\r\nHost: localhost\r\n\r\n';
const STATUS = [
  'POST /v1/actions/echo.cli.status HTTP/1.1',
  'Host: localhost',
  `Authorization: Bearer ${token}`,
  'Content-Length: 0',
  '\r\n',
].join('\r\n');

interface Service {
  url: string;
  child: ChildProcess;
  output: { stdout: string; stderr: string };
  ended: Promise<{ code: number | null; signal: string | null; at: number }>;
}
/** A plain connection that the caller keeps open. */
interface Client { socket: Socket; text: string; closed: Promise<void> }

const failure = (code: string) =>
  ({ ok: false, error: { code, message: expect.any(String) } });

async function call(url: string, sentToken?: string, method = 'GET') {
  const headers: Record<string, string> = {};
  if (sentToken) headers.Authorization = `Bearer ${sentToken}`;
  const response = await fetch(url, { method, headers });
  expect(response.headers.get('content-type')).toBe('application/json');
  return { status: response.status, body: await response.json() };
}

function sendSignal({ child }: Service, signal: typeof signals[number]): number {
  if (onWindows) child.send(signal);
  else child.kill(signal);
  return Date.now();
}

/** Settles when the service refuses a new connection. */
async function refused(url: string): Promise<void> {
  for (;;) {
    const socket = connect(Number(new URL(url).port), '127.0.0.1');
    try {
      await once(socket, 'connect');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ECONNREFUSED') return;
    }
    socket.destroy();
    await delay(20);
  }
}

describe('echo serve as a system service', () => {
  let root: string;
  let gateway: Server;
  let gatewayUrl: string;
  /** The gateway requests that wait for their answer. */
  let held: ServerResponse[];
  let services: Service[];
  let clients: Client[];

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-serve-system-'));
    held = [];
    services = [];
    clients = [];
    gateway = createServer((_req, res) => { held.push(res); });
    gateway.listen(0, '127.0.0.1');
    await once(gateway, 'listening');
    gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    for (const { socket } of clients) socket.destroy();
    for (const { child, ended } of services) {
      child.kill('SIGKILL');
      await ended;
    }
    gateway.closeAllConnections();
    await new Promise(done => gateway.close(done));
    rmSync(root, { recursive: true, force: true });
  });

  const environment = (serviceToken: string | undefined) => ({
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
    ECHO_SERVICE_TOKEN: serviceToken,
  });

  function start(
    options: string[] = [], serviceToken: string | undefined = token,
  ): Promise<Service> {
    const child = spawn(
      process.execPath,
      [
        '--import', 'tsx', ...(onWindows ? ['--import', RAISE_SIGNALS] : []),
        entry, 'serve', '--port', '0', ...options,
      ],
      {
        cwd: repository,
        stdio: ['ignore', 'pipe', 'pipe', ...(onWindows ? ['ipc' as const] : [])],
        env: environment(serviceToken),
      },
    );
    const output = { stdout: '', stderr: '' };
    const ended: Service['ended'] = new Promise(resolve => {
      child.on('close', (code, signal) => resolve({ code, signal, at: Date.now() }));
    });
    const service: Service = { url: '', child, output, ended };
    services.push(service);
    return new Promise((resolve, reject) => {
      child.stderr!.on('data', data => { output.stderr += data; });
      child.stdout!.on('data', data => {
        output.stdout += data;
        if (service.url || !output.stdout.includes('\n')) return;
        service.url = JSON.parse(output.stdout).url;
        resolve(service);
      });
      child.on('error', reject);
      child.on('close', () => reject(new Error(`ended early: ${output.stderr}`)));
    });
  }

  async function open({ url }: Service): Promise<Client> {
    const socket = connect(Number(new URL(url).port), '127.0.0.1');
    await once(socket, 'connect');
    const closed = new Promise<void>(resolve => { socket.on('close', () => resolve()); });
    const client: Client = { socket, text: '', closed };
    clients.push(client);
    socket.on('data', data => { client.text += data; });
    socket.on('error', () => { /* a reset shows as a missing answer */ });
    return client;
  }

  /** One connection that never sent anything and one that is kept open after its answer. */
  async function openIdle(service: Service): Promise<Client[]> {
    const silent = await open(service);
    const kept = await open(service);
    kept.socket.write(HEALTH);
    await vi.waitFor(() => expect(kept.text).toContain('"ok":true'), { timeout: 10000 });
    return [silent, kept];
  }

  /** A call that waits for the gateway. */
  async function openRunning(service: Service): Promise<Client> {
    const caller = await open(service);
    caller.socket.write(STATUS);
    await vi.waitFor(() => expect(held).toHaveLength(1), { timeout: 10000 });
    return caller;
  }

  const succeed = (data: unknown) => {
    held[0].writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ success: true, data, error: null, meta: {} }));
  };

  it('takes the token from the file alone and never prints it', async () => {
    const file = join(root, 'service-token');
    writeFileSync(file, `\r\n \t${fileToken} \r\n\n`);
    for (const [path, serviceToken] of [[file, undefined], [relative(repository, file), token]]) {
      // An undefined argument would select the default token, so the empty text stands for none.
      const service = await start(['--token-file', path!], serviceToken ?? '');
      expect((await call(`${service.url}/v1/actions`, fileToken)).status).toBe(200);
      expect(await call(`${service.url}/v1/actions`, token))
        .toEqual({ status: 401, body: failure('unauthorized') });
      expect(service.output.stdout)
        .toBe(`${JSON.stringify({ event: 'listening', url: service.url })}\n`);
      expect(service.output.stderr).toBe('');
    }
  }, 60000);

  it('exits with code 1 for a bad token file and does not fall back', () => {
    const short = ['short', 'token', 'one'].join('-');
    expect(short).toHaveLength(15);
    const write = (name: string, text: string) => {
      writeFileSync(join(root, name), text);
      return join(root, name);
    };
    mkdirSync(join(root, 'directory'));
    for (const path of [
      join(root, 'missing'), join(root, 'directory'), write('empty', ''),
      write('blank', ' \r\n\t'.repeat(10)), write('short', `  ${short}  \n`),
    ]) {
      const child = spawnSync(
        process.execPath,
        ['--import', 'tsx', entry, 'serve', '--port', '0', '--token-file', path],
        { cwd: repository, encoding: 'utf8', timeout: 20000, env: environment(token) },
      );
      expect(child.status, path).toBe(1);
      expect(child.stdout).toBe('');
      expect(child.stderr).toContain('--token-file');
      for (const secret of [short, token]) expect(child.stderr).not.toContain(secret);
    }
  }, 120000);

  it('answers the health route with any token or none and asks no gateway', async () => {
    const { url } = await start();
    const { actions } = (await call(`${url}/v1/actions`, token)).body.data;
    const healthy = { status: 200, body: { ok: true, data: { version, actions: actions.length } } };
    for (const sentToken of [undefined, fileToken, token]) {
      expect(await call(`${url}/v1/health`, sentToken)).toEqual(healthy);
      expect(await call(`${url}/v1/health?from=manager`, sentToken)).toEqual(healthy);
    }
    for (const sentToken of [undefined, fileToken]) {
      expect(await call(`${url}/v1/health`, sentToken, 'POST'))
        .toEqual({ status: 401, body: failure('unauthorized') });
    }
    expect(await call(`${url}/v1/health`, token, 'POST'))
      .toEqual({ status: 405, body: failure('method_not_allowed') });
    expect(held).toEqual([]);
  }, 60000);

  it.each(signals)('ends at once on %s when no call is running', async signal => {
    const service = await start();
    await openIdle(service);
    const sentAt = sendSignal(service, signal);
    const { code, signal: endedBy, at } = await service.ended;
    expect([code, endedBy]).toEqual([0, null]);
    // The time limit is 20000.
    expect(at - sentAt).toBeLessThan(5000);
  }, 60000);

  it.each(signals)('finishes a running call on %s and runs no later one', async signal => {
    const service = await start();
    const idle = await openIdle(service);
    const caller = await openRunning(service);

    sendSignal(service, signal);
    await refused(service.url);
    for (const { closed } of idle) await closed;
    sendSignal(service, signal);
    caller.socket.write(STATUS);
    await delay(300);
    expect(caller.text).toBe('');
    succeed({ text: 'finished' });

    expect(await service.ended).toMatchObject({ code: 0, signal: null });
    await caller.closed;
    expect(caller.text.match(/HTTP\/1\.1 /g)).toHaveLength(1);
    const [head, body] = caller.text.split('\r\n\r\n');
    expect(head).toContain('HTTP/1.1 200 ');
    expect(JSON.parse(body))
      .toEqual({ ok: true, action: 'echo.cli.status', data: { text: 'finished' } });
    expect(held).toHaveLength(1);
    expect(service.output).toEqual({
      stdout: `${JSON.stringify({ event: 'listening', url: service.url })}\n`, stderr: '',
    });
  }, 60000);

  it.each(signals)('answers 504 after %s without waiting for the gateway', async signal => {
    const service = await start(['--time-limit', '1500']);
    const caller = await openRunning(service);
    const sentAt = sendSignal(service, signal);
    const { code, signal: endedBy, at } = await service.ended;
    expect([code, endedBy]).toEqual([0, null]);
    // The gateway request itself would stay pending for 30000.
    expect(at - sentAt).toBeLessThan(6000);
    await caller.closed;
    const [head, body] = caller.text.split('\r\n\r\n');
    expect(head).toContain('HTTP/1.1 504 ');
    expect(JSON.parse(body)).toEqual(failure('time_limit'));
  }, 60000);

  it('does not cut off a long answer that is being written', async () => {
    const size = 32 * 1024 * 1024;
    const service = await start();
    const caller = await openRunning(service);
    const paused = new Promise<void>(resolve => {
      caller.socket.once('data', () => {
        caller.socket.pause();
        resolve();
      });
    });
    succeed('x'.repeat(size));
    await paused;
    sendSignal(service, 'SIGTERM');
    await refused(service.url);
    await delay(300);
    caller.socket.resume();
    expect(await service.ended).toMatchObject({ code: 0, signal: null });
    await caller.closed;
    const body = caller.text.slice(caller.text.indexOf('\r\n\r\n') + 4);
    expect(JSON.parse(body).data.length).toBe(size);
  }, 60000);
});
