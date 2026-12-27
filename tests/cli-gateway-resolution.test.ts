import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const returnedKey = 'echo_sk_' + 'r'.repeat(8);

function runCli(root: string, preload: string, args: string[], extraEnv: Record<string, string | undefined> = {}): string {
  const tsx = fileURLToPath(import.meta.resolve('tsx'));
  return execFileSync(process.execPath, ['--import', pathToFileURL(tsx).href, '--import', pathToFileURL(preload).href, entry, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      HOME: root,
      USERPROFILE: root,
      APPDATA: join(root, 'appdata'),
      LOCALAPPDATA: join(root, 'localappdata'),
      XDG_CONFIG_HOME: join(root, 'config'),
      XDG_CACHE_HOME: join(root, 'cache'),
      ...extraEnv,
    },
  });
}

it('resolves gateway and API key flags, environment, and stored settings for CLI commands', () => {
  const root = mkdtempSync(join(tmpdir(), 'echo-cli-gateway-'));
  const trace = join(root, 'fetch-trace.json');
  const preload = join(root, 'fetch-preload.mjs');
  writeFileSync(preload, `
    import { appendFileSync } from 'node:fs';
    const trace = process.env.ECHO_FETCH_TRACE;
    const record = (input, init) => {
      const request = new Request(input, init);
      appendFileSync(trace, JSON.stringify({ url: request.url, headers: Object.fromEntries(request.headers), body: request.body ? '' : null }) + '\\n');
    };
    globalThis.fetch = async (input, init) => {
      record(input, init);
      const url = new URL(input instanceof Request ? input.url : input);
      let data = {};
      if (url.pathname === '/auth/signup') data = { api_key: process.env.ECHO_RETURNED_KEY, tenant_id: 'tenant-test', plan: 'free', limits: { daily: 10 } };
      if (url.pathname === '/auth/whoami') data = { tenant_id: 'tenant-test', tenant: { name: 'Test', plan: 'free' } };
      if (url.pathname === '/auth/plans') data = { plans: [] };
      if (url.pathname === '/auth/checkout') data = { checkout_url: 'https://checkout.example.test/session', amount_cents: 100 };
      if (url.pathname === '/health') data = { version: 'test', services: ['gateway'] };
      if (url.pathname === '/engine/stats') data = { total_engines: 1, total_doctrines: 1 };
      return new Response(JSON.stringify({ success: true, data, error: null, meta: {} }), { status: 200 });
    };
  `);
  const env = {
    ECHO_FETCH_TRACE: trace,
    ECHO_RETURNED_KEY: returnedKey,
  };
  try {
    const flagGateway = 'https://flag.example.test';
    const envGateway = 'https://env.example.test';
    const storedGateway = 'https://stored.example.test';
    const flagKey = 'echo_sk_' + 'f'.repeat(8);
    const envKey = 'echo_sk_' + 'e'.repeat(8);

    const doctor = runCli(root, preload, ['--gateway', flagGateway, '--api-key', flagKey, 'doctor'], {
      ...env,
      ECHO_GATEWAY_URL: envGateway,
      ECHO_API_KEY: envKey,
    });
    expect(doctor).toContain(`Gateway URL: ${flagGateway}`);
    expect(doctor).toContain('API Key: Configured');
    expect(doctor).not.toContain(flagKey.slice(-6));
    expect(doctor).not.toContain(flagKey);

    runCli(root, preload, ['signup', 'person@example.test'], { ...env, ECHO_GATEWAY_URL: envGateway });
    const configPath = runCli(root, preload, ['config', 'path'], env).trim();
    expect(JSON.parse(readFileSync(configPath, 'utf8')).apiKey).toBe(returnedKey);

    runCli(root, preload, ['config', 'set', 'gatewayUrl', storedGateway], env);
    runCli(root, preload, ['plans'], env);
    runCli(root, preload, ['--gateway', flagGateway, '--api-key', flagKey, 'upgrade', 'pro'], env);
    runCli(root, preload, ['--gateway', flagGateway, 'init', flagKey], env);
    runCli(root, preload, ['login', flagKey], { ...env, ECHO_GATEWAY_URL: envGateway });

    const requests = readFileSync(trace, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { url: string; headers: Record<string, string> });
    const urls = requests.map(request => request.url);
    expect(urls).toContain(`${flagGateway}/health`);
    expect(urls).toContain(`${envGateway}/auth/signup`);
    expect(urls).toContain(`${storedGateway}/auth/plans`);
    const checkoutIndex = urls.findIndex(url => url === `${flagGateway}/auth/checkout`);
    expect(checkoutIndex).toBeGreaterThan(-1);
    expect(urls[checkoutIndex - 1]).toBe(`${flagGateway}/auth/whoami`);
    expect(urls.filter(url => url.endsWith('/health')).length).toBe(2);
    expect(requests[checkoutIndex - 1].headers['x-echo-api-key']).toBe(flagKey);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
