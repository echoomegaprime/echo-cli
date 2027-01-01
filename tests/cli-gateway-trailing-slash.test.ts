import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const origin = 'https://gateway.example.test';
const testKey = ['test', 'key'].join('-');

// Answers by the end of the path, so a wrong address is seen in the log and not as a failed command.
const PRELOAD = `
import { appendFileSync } from 'node:fs';
const log = new URL('./requests.log', import.meta.url);
const answers = {
  signup: { api_key: 'returned', tenant_id: 'tenant-test', plan: 'free', limits: { daily: 10 } },
  plans: { plans: [] },
  whoami: { tenant_id: 'tenant-test' },
  checkout: { checkout_url: 'https://checkout.example.test/session', amount_cents: 100 },
};
globalThis.fetch = async (input, init) => {
  const url = String(input);
  appendFileSync(log, (init?.method ?? 'GET') + ' ' + url + '\\n');
  const data = answers[url.split('/').pop()];
  return new Response(JSON.stringify({ success: true, data, error: null, meta: {} }));
};
`;

/** Run one command; a non-zero exit code throws. */
function runCli(root: string, args: string[], env: Record<string, string> = {}): void {
  const preload = join(root, 'fetch-preload.mjs');
  writeFileSync(preload, PRELOAD);
  execFileSync(process.execPath, [
    '--import', import.meta.resolve('tsx'),
    '--import', pathToFileURL(preload).href,
    entry,
    ...args,
  ], {
    cwd: root,
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      HOME: root,
      USERPROFILE: root,
      XDG_CONFIG_HOME: join(root, 'config'),
      XDG_CACHE_HOME: join(root, 'cache'),
      APPDATA: join(root, 'appdata'),
      LOCALAPPDATA: join(root, 'localappdata'),
      ECHO_API_KEY: testKey,
      ECHO_GATEWAY_URL: '',
      ...env,
    },
  });
}

it.each([
  { source: 'option', gateway: `${origin}/`, base: origin },
  { source: 'option', gateway: `${origin}/base/`, base: `${origin}/base` },
  { source: 'option', gateway: origin, base: origin },
  { source: 'environment', gateway: `${origin}//`, base: origin },
  { source: 'saved setting', gateway: `${origin}/base//`, base: `${origin}/base` },
])('signup, plans and upgrade join $gateway from the $source with one slash', (testCase) => {
  const { source, gateway, base } = testCase;
  const root = mkdtempSync(join(tmpdir(), 'echo-cli-trailing-slash-'));
  try {
    const option = source === 'option' ? ['--gateway', gateway] : [];
    const env: Record<string, string> = {};
    if (source === 'environment') env.ECHO_GATEWAY_URL = gateway;
    if (source === 'saved setting') runCli(root, ['config', 'set', 'gatewayUrl', gateway]);

    runCli(root, [...option, 'signup', 'person@example.test'], env);
    runCli(root, [...option, 'plans'], env);
    runCli(root, [...option, 'upgrade', 'pro'], env);

    expect(readFileSync(join(root, 'requests.log'), 'utf8').trim().split('\n')).toEqual([
      `POST ${base}/auth/signup`,
      `GET ${base}/auth/plans`,
      `GET ${base}/auth/whoami`,
      `POST ${base}/auth/checkout`,
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60000);
