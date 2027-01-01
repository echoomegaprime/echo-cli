import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const savedGateway = 'https://saved.example.test';

describe('config set gatewayUrl', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-cli-config-gateway-url-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function runConfig(...args: string[]) {
    return spawnSync(process.execPath, [
      '--import', import.meta.resolve('tsx'), entry, 'config', ...args,
    ], {
      cwd: root,
      encoding: 'utf8',
      timeout: 15000,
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
      },
    });
  }

  it.each([
    'gateway.example.test',
    'localhost:8787',
    'ftp://gateway.example.test',
    'http:gateway.example.test',
    'https://',
    'http://gateway.example.test:notaport',
    '',
  ])('rejects "%s" and keeps the saved address', (value) => {
    expect(runConfig('set', 'gatewayUrl', savedGateway).status).toBe(0);

    const rejected = runConfig('set', 'gatewayUrl', value);
    expect(rejected.status).toBe(1);
    expect(rejected.stderr).toMatch(/gateway URL/i);
    expect(`${rejected.stdout}${rejected.stderr}`).not.toContain('gatewayUrl = ');

    expect(runConfig('get', 'gatewayUrl').stdout.trim()).toBe(savedGateway);
  }, 50000);

  it.each([
    'http://localhost:8787',
    'https://gateway.example.test',
    'https://gateway.example.test:8443/base//',
    'HTTPS://Gateway.Example.Test/',
  ])('saves %s exactly as typed', (value) => {
    const saved = runConfig('set', 'gatewayUrl', value);
    expect(saved.status).toBe(0);
    expect(saved.stdout).toContain(`gatewayUrl = ${value}`);
    expect(runConfig('get', 'gatewayUrl').stdout.trim()).toBe(value);
  }, 35000);

  it('does not check other keys as an address', () => {
    expect(runConfig('set', 'defaultDomain', 'localhost:8787').status).toBe(0);
    expect(runConfig('get', 'defaultDomain').stdout.trim()).toBe('localhost:8787');
  }, 35000);
});
