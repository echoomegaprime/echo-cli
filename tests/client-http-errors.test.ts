import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../src/config.js', () => ({
  getGatewayUrl: () => 'https://gateway.example.com',
  requireApiKey: () => 'test-api-key',
}));

import { EchoClient } from '../src/client.js';

function response(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
}

describe('EchoClient HTTP error handling', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  for (const method of ['request', 'publicRequest'] as const) {
    it(`${method} preserves the status for an HTTP error with a non-JSON body`, async () => {
      fetchSpy.mockResolvedValue(response('<html>Bad gateway</html>', 502));
      const client = new EchoClient('https://gateway.example.com', 'my-key');

      await expect(client[method]('/health')).rejects.toMatchObject({
        code: 'HTTP_502',
        status: 502,
      });
      await expect(client[method]('/health')).rejects.toHaveProperty('message', expect.stringContaining('502'));
    });

    it(`${method} preserves a JSON error envelope`, async () => {
      fetchSpy.mockResolvedValue(
        response(JSON.stringify({ success: false, data: null, error: { message: 'Too many requests', code: 'RATE_LIMITED' }, meta: {} }), 429)
      );
      const client = new EchoClient('https://gateway.example.com', 'my-key');

      await expect(client[method]('/health')).rejects.toMatchObject({
        message: 'Too many requests',
        code: 'RATE_LIMITED',
        status: 429,
      });
    });

    it(`${method} reports a fetch failure as a network error`, async () => {
      fetchSpy.mockRejectedValue(new Error('connection refused'));
      const client = new EchoClient('https://gateway.example.com', 'my-key');

      await expect(client[method]('/health')).rejects.toMatchObject({
        message: 'connection refused',
        code: 'NETWORK_ERROR',
        status: 0,
      });
    });

    it(`${method} returns data from a successful JSON response`, async () => {
      fetchSpy.mockResolvedValue(
        response(JSON.stringify({ success: true, data: { ok: true }, error: null, meta: {} }))
      );
      const client = new EchoClient('https://gateway.example.com', 'my-key');

      await expect(client[method]('/health')).resolves.toEqual({ ok: true });
    });

    it(`${method} rejects a successful response with a non-JSON body`, async () => {
      fetchSpy.mockResolvedValue(response('not json'));
      const client = new EchoClient('https://gateway.example.com', 'my-key');

      await expect(client[method]('/health')).rejects.toMatchObject({
        code: 'HTTP_200',
        status: 200,
      });
    });
  }
});
