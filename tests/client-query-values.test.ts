import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/config.js', () => ({
  getGatewayUrl: () => 'https://gateway.example.com',
  requireApiKey: () => 'test-api-key',
}));

import { EchoClient } from '../src/client.js';

interface WorkerCall {
  worker: string;
  path: string;
  method: string;
}

const endpoints = [
  {
    name: 'toolList',
    call: (client: EchoClient, value?: string) => client.toolList(value),
    worker: 'echo-tool-discovery',
    pathname: '/tools',
    param: 'category',
  },
  {
    name: 'scraperJobs',
    call: (client: EchoClient, value?: string) => client.scraperJobs(value),
    worker: 'echo-scraper-orchestrator',
    pathname: '/jobs',
    param: 'status',
  },
  {
    name: 'dashboardUsage',
    call: (client: EchoClient, value?: string) => client.dashboardUsage(value),
    worker: 'echo-sdk-dashboard',
    pathname: '/usage',
    param: 'period',
  },
];

async function capture(send: (client: EchoClient) => Promise<unknown>): Promise<WorkerCall> {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ success: true, data: {}, error: null, meta: {} }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  );

  await send(new EchoClient('https://gateway.example.com', 'my-key'));

  expect(fetchSpy).toHaveBeenCalledOnce();
  const [url, options] = fetchSpy.mock.calls[0] as [string, RequestInit];
  expect(url).toBe('https://gateway.example.com/worker/call');
  return JSON.parse(String(options.body)) as WorkerCall;
}

describe.each(endpoints)('EchoClient.$name', ({ call, worker, pathname, param }) => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['data & files', 'c++ #1', 'a=b&limit=1', '50%26 off'])(
    'sends %j as the only query parameter',
    async value => {
      const body = await capture(client => call(client, value));
      const url = new URL(`https://worker.example.com${body.path}`);

      expect(body.path).not.toContain('#');
      expect(url.pathname).toBe(pathname);
      expect([...url.searchParams.entries()]).toEqual([[param, value]]);
      expect(body.worker).toBe(worker);
      expect(body.method).toBe('GET');
    }
  );

  it('leaves a simple value unchanged', async () => {
    const body = await capture(client => call(client, 'simple'));

    expect(body).toEqual({ worker, path: `${pathname}?${param}=simple`, method: 'GET' });
  });

  it('sends no query string without a value', async () => {
    const body = await capture(client => call(client));

    expect(body).toEqual({ worker, path: pathname, method: 'GET' });
  });
});
