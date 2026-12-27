import { afterEach, describe, expect, it, vi } from 'vitest';
import { EchoApiError, EchoClient } from '../src/client.js';

const envelope = (data: unknown) => ({ success: true, data, error: null, meta: { ts: '', version: '', name: '' } });

function responseFor(signal: AbortSignal, body: string, delay = 0, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => new Promise((resolve, reject) => {
      const finish = () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      };
      if (signal.aborted) {
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        return;
      }
      const timer = setTimeout(finish, delay);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      }, { once: true });
    }),
  } as Response;
}

function clientWithFetch(body: string, delay = 0, status = 200) {
  const fetchMock = vi.fn(async (_url: string, options: RequestInit) =>
    responseFor(options.signal as AbortSignal, body, delay, status));
  vi.stubGlobal('fetch', fetchMock);
  return { client: new EchoClient('https://gateway.example.com', 'plain-test-key'), fetchMock };
}

afterEach(() => vi.unstubAllGlobals());

describe('EchoClient body deadlines', () => {
  for (const method of ['request', 'publicRequest'] as const) {
    it(`${method} times out while the body is stalled`, async () => {
      const { client } = clientWithFetch(JSON.stringify(envelope({ ready: false })), 100);

      await expect(client[method]('/slow-body', { timeout: 10 })).rejects.toMatchObject({ code: 'TIMEOUT', status: 408 });
    });

    it(`${method} keeps a timeout when headers never arrive`, async () => {
      const fetchMock = vi.fn((_url: string, options: RequestInit) => new Promise<Response>((_resolve, reject) => {
        const signal = options.signal as AbortSignal;
        signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
      }));
      vi.stubGlobal('fetch', fetchMock);
      const client = new EchoClient('https://gateway.example.com', 'plain-test-key');

      await expect(client[method]('/no-headers', { timeout: 10 })).rejects.toMatchObject({ code: 'TIMEOUT', status: 408 });
    });

    it(`${method} resolves a body that completes before the deadline`, async () => {
      const { client } = clientWithFetch(JSON.stringify(envelope({ parts: ['one', 'two'] })), 1);

      await expect(client[method]('/complete', { timeout: 50 })).resolves.toEqual({ parts: ['one', 'two'] });
    });

    it(`${method} reports complete non-JSON responses with their HTTP status`, async () => {
      const { client } = clientWithFetch('not-json', 0, 200);

      await expect(client[method]('/invalid-json', { timeout: 50 })).rejects.toMatchObject({ code: 'HTTP_200', status: 200 });
    });
  }

  it('keeps failed connection errors as NETWORK_ERROR', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connection failed'); }));
    const client = new EchoClient('https://gateway.example.com', 'plain-test-key');

    await expect(client.request('/offline', { timeout: 50 })).rejects.toEqual(expect.objectContaining({
      code: 'NETWORK_ERROR', status: 0, message: 'connection failed',
    } satisfies Partial<EchoApiError>));
  });
});
