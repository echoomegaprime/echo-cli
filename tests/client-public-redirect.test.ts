import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/config.js', () => ({
  getGatewayUrl: () => 'https://gateway.example.com',
  requireApiKey: () => 'plain-test-key',
}));

import { EchoApiError, EchoClient } from '../src/client.js';

interface Seen {
  method?: string;
  url?: string;
  headers: IncomingHttpHeaders;
  body: string;
}

interface Reply {
  status: number;
  location?: string;
  body?: unknown;
}

const success = (data: unknown) => ({ success: true, data, error: null, meta: {} });

/** Answers every request with `reply()` and records what was received. */
async function listen(seen: Seen[], reply: () => Reply): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => { body += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      const { status, location, body: answer } = reply();
      res.writeHead(status, {
        'Content-Type': 'application/json',
        ...(location ? { Location: location } : {}),
      });
      res.end(answer === undefined ? '' : JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

async function close(server: Server): Promise<void> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeAllConnections();
  await closed;
}

describe('EchoClient public redirects', () => {
  let gateway: { server: Server; origin: string };
  let other: { server: Server; origin: string };
  let gatewaySeen: Seen[];
  let otherSeen: Seen[];
  let gatewayReply: Reply;
  let client: EchoClient;

  beforeEach(async () => {
    gatewaySeen = [];
    otherSeen = [];
    gatewayReply = { status: 200, body: success({ from: 'gateway' }) };
    gateway = await listen(gatewaySeen, () => gatewayReply);
    other = await listen(otherSeen, () => ({ status: 200, body: success({ from: 'other' }) }));
    client = new EchoClient(gateway.origin, 'plain-test-key');
  });

  afterEach(async () => {
    await Promise.all([close(gateway.server), close(other.server)]);
  });

  for (const [method, status] of [['GET', 302], ['POST', 307]] as const) {
    it(`sends nothing to another origin when a ${method} is answered with ${status}`, async () => {
      gatewayReply = { status, location: `${other.origin}/elsewhere` };
      const body = method === 'POST' ? { name: 'new user' } : undefined;

      const error = await client.publicRequest('/auth/plans', { method, body })
        .catch((e: unknown) => e);

      expect(otherSeen).toEqual([]);
      expect(gatewaySeen).toHaveLength(1);
      expect(error).toBeInstanceOf(EchoApiError);
      expect(error).toMatchObject({ code: `HTTP_${status}`, status });
    });
  }

  it('rejects a redirect whose body is a successful envelope', async () => {
    gatewayReply = { status: 302, location: other.origin, body: success({ from: 'gateway' }) };

    await expect(client.publicRequest('/auth/plans')).rejects.toBeInstanceOf(EchoApiError);
    expect(otherSeen).toEqual([]);
  });

  it('sends the JSON body without the key to the gateway and returns the data', async () => {
    const result = await client.publicRequest('/auth/signup', {
      method: 'POST',
      body: { name: 'new user' },
    });

    expect(result).toEqual({ from: 'gateway' });
    expect(gatewaySeen).toHaveLength(1);
    expect(gatewaySeen[0]).toMatchObject({ method: 'POST', url: '/auth/signup' });
    expect(gatewaySeen[0].headers).not.toHaveProperty('x-echo-api-key');
    expect(JSON.parse(gatewaySeen[0].body)).toEqual({ name: 'new user' });
  });

  it('keeps the message, code and status of a gateway error envelope', async () => {
    const error = { message: 'Too many requests', code: 'RATE_LIMITED' };
    gatewayReply = { status: 429, body: { success: false, data: null, error, meta: {} } };

    const caught = await client.publicRequest('/auth/plans').catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(EchoApiError);
    expect(caught).toMatchObject({ ...error, status: 429 });
  });
});
