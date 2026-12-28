import { afterEach, describe, expect, it, vi } from 'vitest';
import { EchoClient } from '../src/client.js';

const envelope = { success: true, data: {}, error: null, meta: {} };

afterEach(() => vi.unstubAllGlobals());

describe('EchoClient path IDs', () => {
  it('keeps reserved characters in direct IDs inside one encoded path step', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(envelope), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new EchoClient('https://gateway.example.com/sdk/v1', 'plain-test-key');
    const id = '../auth/keys?x#y %';

    await client.engineGet(id);
    await client.webhooksDelete(id);
    await client.webhooksTest(id);

    expect(fetchMock.mock.calls.map(([url, options]) => [String(url), (options as RequestInit).method])).toEqual([
      [`https://gateway.example.com/sdk/v1/engine/${encodeURIComponent(id)}`, 'GET'],
      [`https://gateway.example.com/sdk/v1/webhooks/${encodeURIComponent(id)}`, 'DELETE'],
      [`https://gateway.example.com/sdk/v1/webhooks/${encodeURIComponent(id)}/test`, 'POST'],
    ]);
  });

  it('encodes worker IDs in the path field while preserving the worker routes', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(envelope), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new EchoClient('https://gateway.example.com/sdk/v1', 'plain-test-key');
    const id = '../auth/keys?x#y %';

    await client.botLogs(id);
    await client.scraperResults(id);

    expect(fetchMock.mock.calls.map(([, options]) => JSON.parse(String((options as RequestInit).body)))).toEqual([
      { worker: 'echo-bot-factory', path: `/deployments/${encodeURIComponent(id)}/logs`, method: 'GET' },
      { worker: 'echo-scraper-orchestrator', path: `/jobs/${encodeURIComponent(id)}/results`, method: 'GET' },
    ]);
  });

  it('leaves safe IDs unchanged', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(envelope), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new EchoClient('https://gateway.example.com/sdk/v1', 'plain-test-key');

    await client.webhooksTest('engine.v1-id');

    expect(String(fetchMock.mock.calls[0][0])).toBe('https://gateway.example.com/sdk/v1/webhooks/engine.v1-id/test');
  });
});
