import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));

function runPlans(mode: string): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'echo-cli-plans-'));
  const preload = join(root, 'fetch-preload.mjs');
  writeFileSync(preload, `
    globalThis.fetch = async () => {
      const mode = process.env.ECHO_PLANS_MODE;
      if (mode === 'network') throw new Error('network unavailable');
      if (mode === 'invalid-json') return new Response('not json', { status: 200 });
      if (mode === 'http-error' || mode === 'envelope-error') {
        return new Response(JSON.stringify({ success: false, data: null, error: { code: 'PLAN_FAILURE', message: 'plans request failed' }, meta: {} }), { status: mode === 'http-error' ? 500 : 200 });
      }
      return new Response(JSON.stringify({ success: true, data: { plans: mode === 'empty' ? [] : [{ id: 'starter', name: 'Starter', price_monthly: 0, daily_limit: 12, features: ['basic access'] }] }, error: null, meta: {} }), { status: 200 });
    };
  `);

  try {
    const tsx = fileURLToPath(import.meta.resolve('tsx'));
    try {
      const output = execFileSync(process.execPath, ['--import', pathToFileURL(tsx).href, '--import', pathToFileURL(preload).href, entry, 'plans'], {
        cwd: root,
        encoding: 'utf8',
        timeout: 15000,
        env: {
          ...process.env,
          ECHO_PLANS_MODE: mode,
          HOME: root,
          USERPROFILE: root,
          APPDATA: join(root, 'appdata'),
          LOCALAPPDATA: join(root, 'localappdata'),
          XDG_CONFIG_HOME: join(root, 'config'),
          XDG_CACHE_HOME: join(root, 'cache'),
        },
      });
      return { status: 0, output };
    } catch (error) {
      const result = error as { status?: number; stdout?: string | Buffer; stderr?: string | Buffer };
      return { status: result.status ?? -1, output: `${result.stdout?.toString() ?? ''}${result.stderr?.toString() ?? ''}` };
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it('reports gateway plan errors and exits unsuccessfully for HTTP and envelope failures', () => {
  for (const mode of ['http-error', 'envelope-error']) {
    const result = runPlans(mode);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('plans request failed');
    expect(result.output).not.toContain('Cannot read properties');
  }
});

it('exits unsuccessfully for network and invalid JSON failures', () => {
  for (const mode of ['network', 'invalid-json']) {
    expect(runPlans(mode).status).not.toBe(0);
  }
});

it('prints successful plans and accepts an empty plan list', () => {
  const populated = runPlans('populated');
  expect(populated.status).toBe(0);
  expect(populated.output).toContain('Starter');
  expect(populated.output).toContain('basic access');

  expect(runPlans('empty').status).toBe(0);
});
