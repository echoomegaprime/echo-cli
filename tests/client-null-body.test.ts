import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../src/config.js', () => ({
  getGatewayUrl: () => 'https://gateway.example.com',
  requireApiKey: () => 'test-api-key',
}));

import { EchoApiError, EchoClient } from '../src/client.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('EchoClient JSON null bodies', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  for (const method of ['request', 'publicRequest'] as const) {
    for (const status of [502, 401, 200]) {
      it(`${method} keeps status ${status} when the body is null`, async () => {
        fetchSpy.mockResolvedValue(jsonResponse(null, status));
        const client = new EchoClient('https://gateway.example.com', 'my-key');

        const err = await client[method]('/health').catch((e: unknown) => e);

        expect(err).toBeInstanceOf(EchoApiError);
        expect(err).toMatchObject({
          code: `HTTP_${status}`,
          status,
          message: expect.stringContaining(String(status)),
        });
      });
    }

    it(`${method} resolves to null when a successful envelope has null data`, async () => {
      fetchSpy.mockResolvedValue(
        jsonResponse({ success: true, data: null, error: null, meta: {} })
      );
      const client = new EchoClient('https://gateway.example.com', 'my-key');

      await expect(client[method]('/health')).resolves.toBeNull();
    });

    it(`${method} keeps the message, code and status of a JSON error envelope`, async () => {
      const error = { message: 'Key was revoked', code: 'KEY_REVOKED' };
      fetchSpy.mockResolvedValue(jsonResponse({ success: false, data: null, error, meta: {} }, 401));
      const client = new EchoClient('https://gateway.example.com', 'my-key');

      await expect(client[method]('/health')).rejects.toMatchObject({ ...error, status: 401 });
    });

    it(`${method} still reports a failed fetch as a network error`, async () => {
      fetchSpy.mockRejectedValue(new TypeError('fetch failed'));
      const client = new EchoClient('https://gateway.example.com', 'my-key');

      await expect(client[method]('/health')).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
        status: 0,
      });
    });
  }
});
