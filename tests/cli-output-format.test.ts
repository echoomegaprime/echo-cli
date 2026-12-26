import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));

function runCli(root: string, args: string[], preload?: string): string {
  const imports = ['--import', import.meta.resolve('tsx')];
  if (preload) imports.push('--import', pathToFileURL(preload).href);
  return execFileSync(process.execPath, [...imports, entry, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      CI: '1',
      NO_COLOR: '1',
      ECHO_API_KEY: 'sample-key',
      HOME: root,
      USERPROFILE: root,
      XDG_CONFIG_HOME: join(root, 'config'),
      XDG_CACHE_HOME: join(root, 'cache'),
    },
  });
}

describe('CLI output format setting', () => {
  it('uses the saved format unless an explicit format is provided', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-cli-output-format-'));
    const preload = join(root, 'fetch-preload.mjs');
    writeFileSync(preload, `
      globalThis.fetch = async () => new Response(JSON.stringify({
        success: true,
        data: { status: 'ok', version: '1.0' },
        error: null,
        meta: { ts: 'now', version: '1.0', name: 'test' }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    `);

    try {
      const json = runCli(root, ['config', 'set', 'outputFormat', 'json']);
      expect(json).toContain('outputFormat = json');
      expect(JSON.parse(runCli(root, ['status'], preload))).toEqual({ status: 'ok', version: '1.0' });

      runCli(root, ['config', 'set', 'outputFormat', 'table']);
      const table = runCli(root, ['status'], preload);
      expect(table).toContain('status');
      expect(table).toContain('version');
      expect(table).not.toContain('"status": "ok"');

      expect(runCli(root, ['--format', 'text', 'status'], preload)).toContain('status: ok');

      runCli(root, ['config', 'set', 'outputFormat', 'text']);
      expect(JSON.parse(runCli(root, ['--format', 'json', 'status'], preload))).toEqual({ status: 'ok', version: '1.0' });

      const noSettingRoot = mkdtempSync(join(tmpdir(), 'echo-cli-output-default-'));
      try {
        expect(runCli(noSettingRoot, ['status'], preload)).toContain('status: ok');
      } finally {
        rmSync(noSettingRoot, { recursive: true, force: true });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 15000);
});
