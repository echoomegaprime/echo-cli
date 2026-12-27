import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/config.js', () => ({
  getGatewayUrl: () => 'https://gateway.example.com',
  requireApiKey: () => 'test-api-key',
}));

import { EchoClient } from '../src/client.js';

const bases = [
  { base: 'https://gw.example.com/sdk/v1', prefix: '/sdk/v1' },
  { base: 'https://gw.example.com/sdk/v1/', prefix: '/sdk/v1' },
  { base: 'https://gw.example.com', prefix: '' },
  { base: 'https://gw.example.com/', prefix: '' },
];

describe.each(bases)('EchoClient with the base address $base', ({ base, prefix }) => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true, data: {}, error: null, meta: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  function requestedUrl(): URL {
    expect(fetchSpy).toHaveBeenCalledOnce();
    return new URL(String(fetchSpy.mock.calls[0][0]));
  }

  it('sends engineSearch below the base path with its query values', async () => {
    await new EchoClient(base, 'my-key').engineSearch('a/b & c?', 3);

    const url = requestedUrl();
    expect(url.host).toBe('gw.example.com');
    expect(url.pathname).toBe(`${prefix}/engine/search`);
    expect([...url.searchParams.entries()]).toEqual([['q', 'a/b & c?'], ['limit', '3']]);
  });

  it('sends publicRequest below the base path', async () => {
    await new EchoClient(base, 'my-key').publicRequest('/plans');

    expect(requestedUrl().href).toBe(`https://gw.example.com${prefix}/plans`);
  });
});
