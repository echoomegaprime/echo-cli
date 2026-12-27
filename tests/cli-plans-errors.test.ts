import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));

interface Answer {
  status?: number;
  body?: string;
  networkError?: string;
}

function runPlans(answer: Answer): { code: number | null; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'echo-cli-plans-'));
  try {
    const preload = join(root, 'fetch-preload.mjs');
    writeFileSync(preload, `
const answer = ${JSON.stringify(answer)};
globalThis.fetch = async (url) => {
  if (new URL(url).pathname !== '/auth/plans') throw new Error('unexpected request: ' + url);
  if (answer.networkError) throw new TypeError(answer.networkError);
  return new Response(answer.body, { status: answer.status ?? 200 });
};
`);
    const result = spawnSync(process.execPath, [
      '--import', import.meta.resolve('tsx'),
      '--import', pathToFileURL(preload).href,
      entry,
      'plans',
    ], {
      cwd: root,
      timeout: 15000,
      encoding: 'utf8',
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
        ECHO_API_KEY: '',
        ECHO_GATEWAY_URL: '',
      },
    });
    if (result.error) throw result.error;
    return { code: result.status, output: result.stdout + result.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function success(plans: unknown[]): string {
  return JSON.stringify({ success: true, data: { plans }, error: null, meta: {} });
}

describe('plans command exit code and error message', () => {
  it.each([200, 503])('prints the gateway message and fails for HTTP status %i', (status) => {
    const message = 'Plan catalog is being rebuilt';
    const error = { code: 'PLANS_UNAVAILABLE', message };
    const body = JSON.stringify({ success: false, data: null, error, meta: {} });
    const { code, output } = runPlans({ status, body });
    expect(output).toContain(message);
    expect(output).not.toContain('Cannot read properties');
    expect(code).toBe(1);
  }, 20000);

  it('fails when the request fails at the network level', () => {
    const { code, output } = runPlans({ networkError: 'fixture network failure' });
    expect(output).toContain('fixture network failure');
    expect(code).toBe(1);
  }, 20000);

  it('fails when the answer is not JSON', () => {
    const { code } = runPlans({ status: 502, body: '<html>Bad gateway</html>' });
    expect(code).toBe(1);
  }, 20000);

  it('prints the name and features of each plan and succeeds', () => {
    const { code, output } = runPlans({
      body: success([
        { id: 'free', name: 'Free', price_monthly: 0, daily_limit: 100, features: ['Search'] },
        { id: 'pro', name: 'Pro', price_monthly: 49, daily_limit: 5000, features: ['Webhooks'] },
      ]),
    });
    for (const text of ['Free', 'Search', 'Pro', 'Webhooks']) expect(output).toContain(text);
    expect(code).toBe(0);
  }, 20000);

  it('succeeds with an empty plan list', () => {
    const { code, output } = runPlans({ body: success([]) });
    expect(output).toContain('Echo SDK Plans');
    expect(code).toBe(0);
  }, 20000);
});
