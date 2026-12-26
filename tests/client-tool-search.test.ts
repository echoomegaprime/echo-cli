import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/config.js', () => ({
  getGatewayUrl: () => 'https://gateway.example.com',
  requireApiKey: () => 'test-api-key',
}));

import { EchoClient } from '../src/client.js';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('EchoClient.toolSearch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends the query, limit, and encoded category in the worker path', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ success: true, data: { tools: [] }, error: null, meta: {} })
    );
    const client = new EchoClient('https://gateway.example.com', 'my-key');

    await client.toolSearch('pdf', 'data & files', 7);

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [, options] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(options.body)) as { path: string };
    const path = new URL(`https://worker.example.com${body.path}`);
    expect(path.pathname).toBe('/search');
    expect(path.searchParams.get('q')).toBe('pdf');
    expect(path.searchParams.get('limit')).toBe('7');
    expect(path.searchParams.get('category')).toBe('data & files');
  });

  it('uses the default limit and omits category when it is not provided', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ success: true, data: { tools: [] }, error: null, meta: {} })
    );
    const client = new EchoClient('https://gateway.example.com', 'my-key');

    await client.toolSearch('pdf');

    const [, options] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(options.body)) as { path: string };
    const path = new URL(`https://worker.example.com${body.path}`);
    expect(path.searchParams.get('q')).toBe('pdf');
    expect(path.searchParams.get('limit')).toBe('10');
    expect(path.searchParams.has('category')).toBe(false);
  });
});
