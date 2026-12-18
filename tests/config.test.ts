import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock the `conf` package so tests never touch the real on-disk config store
// (the "echo-prime-nodejs" config directory on the machine running the suite).
const store: Record<string, unknown> = {
  apiKey: '',
  gatewayUrl: 'https://echo-sdk-gateway.bmcii1976.workers.dev',
};

vi.mock('conf', () => ({
  default: class MockConf {
    get(key: string) {
      return store[key];
    }
    set(key: string, value: unknown) {
      store[key] = value;
    }
  },
}));

// Built at runtime so the fixture is obviously not a credential and secret scanners do not flag it.
const FAKE_KEY = ['fixture', 'only', 'value', 'abcdef'].join('-');

describe('config', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    store.apiKey = '';
    store.gatewayUrl = 'https://echo-sdk-gateway.bmcii1976.workers.dev';
    delete process.env.ECHO_API_KEY;
    delete process.env.ECHO_GATEWAY_URL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('getApiKey prefers ECHO_API_KEY env var over stored config', async () => {
    store.apiKey = 'stored-key';
    process.env.ECHO_API_KEY = 'env-key';
    const { getApiKey } = await import('../src/config.js');
    expect(getApiKey()).toBe('env-key');
  });

  it('getApiKey falls back to stored config when env var is unset', async () => {
    store.apiKey = 'stored-key';
    const { getApiKey } = await import('../src/config.js');
    expect(getApiKey()).toBe('stored-key');
  });

  it('getApiKey returns an empty string when neither source is configured', async () => {
    const { getApiKey } = await import('../src/config.js');
    expect(getApiKey()).toBe('');
  });

  it('getGatewayUrl prefers ECHO_GATEWAY_URL env var over stored config', async () => {
    process.env.ECHO_GATEWAY_URL = 'https://custom-gateway.example.com';
    const { getGatewayUrl } = await import('../src/config.js');
    expect(getGatewayUrl()).toBe('https://custom-gateway.example.com');
  });

  it('getGatewayUrl falls back to the stored default gateway', async () => {
    const { getGatewayUrl } = await import('../src/config.js');
    expect(getGatewayUrl()).toBe('https://echo-sdk-gateway.bmcii1976.workers.dev');
  });

  it('requireApiKey returns the key when one is configured', async () => {
    process.env.ECHO_API_KEY = 'a-real-key';
    const { requireApiKey } = await import('../src/config.js');
    expect(requireApiKey()).toBe('a-real-key');
  });

  it('requireApiKey exits the process with a helpful message when no key is configured', async () => {
    const { requireApiKey } = await import('../src/config.js');
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code})`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => requireApiKey()).toThrow('process.exit(1)');
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('No API key configured'));

    exitSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('configValueForDisplay always masks the API key', async () => {
    const { configValueForDisplay } = await import('../src/config.js');
    const key = FAKE_KEY;
    expect(configValueForDisplay('apiKey', key)).toBe('***abcdef');
    expect(configValueForDisplay('apiKey', key)).not.toContain('fixture');
    expect(configValueForDisplay('apiKey', 'short')).toBe('***');
    expect(configValueForDisplay('apiKey', '')).toBe('(not set)');
    expect(configValueForDisplay('apiKey', undefined)).toBe('(not set)');
    // Non-secret settings are shown as stored.
    expect(configValueForDisplay('gatewayUrl', 'https://gw.example.com')).toBe('https://gw.example.com');
    expect(configValueForDisplay('verbose', false)).toBe(false);
  });

  it('safeConfigStore masks the API key and leaves the other settings intact', async () => {
    const { safeConfigStore } = await import('../src/config.js');
    const shown = safeConfigStore({ apiKey: FAKE_KEY, gatewayUrl: 'https://gw.example.com' });
    expect(shown).toEqual({ apiKey: '***abcdef', gatewayUrl: 'https://gw.example.com' });
    expect(safeConfigStore({ apiKey: '', gatewayUrl: 'x' }).apiKey).toBe('(not set)');
  });

  it('configEntryForDisplay reads one setting from the masked view', async () => {
    const { configEntryForDisplay } = await import('../src/config.js');
    const stored = { apiKey: FAKE_KEY, gatewayUrl: 'https://gw.example.com', verbose: false };
    expect(configEntryForDisplay(stored, 'apiKey')).toBe('***abcdef');
    expect(configEntryForDisplay(stored, 'gatewayUrl')).toBe('https://gw.example.com');
    expect(configEntryForDisplay(stored, 'verbose')).toBe(false);
    expect(configEntryForDisplay(stored, 'noSuchKey')).toBeUndefined();
    // The caller's store is not modified.
    expect(stored.apiKey).toBe(FAKE_KEY);
  });
});
