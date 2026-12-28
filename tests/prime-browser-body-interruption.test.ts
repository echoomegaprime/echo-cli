import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BrowserClient, BrowserError } from '../src/prime/browser.js';

// Loopback stand-in for the ShadowGlass relay. No real Chrome or extension is used.
const LONG = { rpc: 10000, shot: 10000 };
const SHORT = { rpc: 400, shot: 400 };
const servers: Server[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (servers.length) {
    const server = servers.pop()!;
    server.closeAllConnections();
    await new Promise<void>(r => server.close(() => r()));
  }
});
type Rpc = { type: string; expression?: string };
const rpcOf = (body: unknown) => JSON.parse(String(body)) as Rpc;
/** The data of a normal relay answer. */
function dataFor({ type, expression }: Rpc): unknown {
  if (type === 'page_content') {
    return { url: 'https://example.com/', title: 'Page', body: 'Readable page text', nodes: [] };
  }
  if (type === 'cdp_screenshot') return { dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAA=' };
  if (type === 'cdp_evaluate') {
    return expression?.startsWith('JSON.stringify') ? '[951,937,2,0,0,1349]' : 'ok';
  }
  if (type === 'tabs_list') return [{ id: 5, url: 'https://example.com/', title: 'Page' }];
  return {};
}
/** Sends the headers and the first part of an answer, then leaves the body open. */
const partial = (res: ServerResponse) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.write('{"ok":true,');
};
/** Answers every action normally, except `special`, which `answer` handles. */
async function serve(special: string, answer: (res: ServerResponse) => void, timeouts = LONG) {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const rpc = rpcOf(Buffer.concat(chunks).toString('utf8'));
      seen.push(rpc.type);
      if (rpc.type === special) answer(res);
      else res.end(JSON.stringify({ ok: true, data: dataFor(rpc) }));
    });
  });
  servers.push(server);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const relayUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, client: new BrowserClient({ relayUrl }, timeouts) };
}
/** Calls `arrived` once fetch has the headers for `type`, before the client sees the response. */
function onHeaders(type: string, arrived: () => void = () => undefined) {
  const real = globalThis.fetch;
  const hook = vi.fn(arrived);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = await real(input, init);
    if (rpcOf(init?.body).type === type) hook();
    return response;
  });
  return hook;
}
/** Replaces fetch: the body for `type` ends early, without a read error, when its signal ends. */
function endsEarly(type: string, stalled: () => void = () => undefined) {
  const seen: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const rpc = rpcOf(init?.body);
    seen.push(rpc.type);
    if (rpc.type !== type) return Response.json({ ok: true, data: dataFor(rpc) });
    return new Response(new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('{"ok":true,'));
        init!.signal!.addEventListener('abort', () => stream.close(), { once: true });
        stalled();
      },
    }));
  });
  return seen;
}
const failure = (work: Promise<unknown>) => work.then(
  () => { throw new Error('the call was expected to reject'); },
  (error: unknown) => error,
);
function expectInterrupted(error: unknown) {
  expect(error).toBeInstanceOf(BrowserError);
  expect(error).toMatchObject({ status: 499, message: 'Interrupted' });
}
function expectTimedOut(error: unknown) {
  expect(error).toBeInstanceOf(BrowserError);
  expect(error).toMatchObject({
    status: 504, message: expect.stringMatching(/timed out.*outcome unknown/),
  });
}
const calls = [
  {
    name: 'tabs', type: 'tabs_list', sent: ['tabs_list'],
    call: (c: BrowserClient, s?: AbortSignal): Promise<unknown> => c.tabs(s),
  },
  {
    name: 'click', type: 'cdp_click_at', sent: ['cdp_click_at'],
    call: (c: BrowserClient, s?: AbortSignal): Promise<unknown> => c.click(5, { x: 1, y: 2 }, s),
  },
  {
    name: 'type', type: 'cdp_type', sent: ['cdp_evaluate', 'cdp_type'],
    call: (c: BrowserClient, s?: AbortSignal): Promise<unknown> => c.type(5, 'hello', s),
  },
  {
    name: 'fill', type: 'fill', sent: ['fill'],
    call: (c: BrowserClient, s?: AbortSignal): Promise<unknown> => c.fill(5, '#q', 'echo', s),
  },
];

describe.each(calls)('BrowserClient.$name after the response headers', ({ call, type, sent }) => {
  it.each([0, 50])('reports a caller abort in the body as Interrupted (%i ms)', async wait => {
    const { client, seen } = await serve(type, partial);
    const controller = new AbortController();
    const headers = onHeaders(type, () => {
      if (wait) setTimeout(() => controller.abort(), wait);
      else controller.abort();
    });
    expectInterrupted(await failure(call(client, controller.signal)));
    expect(headers).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(sent);
  });
  it('reports a caller abort that ends the body early as Interrupted', async () => {
    const controller = new AbortController();
    const seen = endsEarly(type, () => { setTimeout(() => controller.abort(), 10); });
    expectInterrupted(await failure(call(new BrowserClient(), controller.signal)));
    expect(seen).toEqual(sent);
  });
  it.each([false, true])('says the outcome is unknown at the limit (signal: %s)', async given => {
    const { client, seen } = await serve(type, partial, SHORT);
    const headers = onHeaders(type);
    const signal = given ? new AbortController().signal : undefined;
    expectTimedOut(await failure(call(client, signal)));
    expect(headers).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(sent);
  });
  it('says the outcome is unknown when the limit ends the body early', async () => {
    const seen = endsEarly(type);
    expectTimedOut(await failure(call(new BrowserClient(undefined, SHORT))));
    expect(seen).toEqual(sent);
  });
  it('keeps the plain 504 when the relay closes the connection in the body', async () => {
    let open: ServerResponse | undefined;
    const { client, seen } = await serve(type, res => { open = res; partial(res); });
    onHeaders(type, () => { open?.destroy(); });
    const error = await failure(call(client, new AbortController().signal));
    expect(error).toBeInstanceOf(BrowserError);
    expect(error).toMatchObject({ status: 504, message: 'Relay response was interrupted' });
    expect(seen).toEqual(sent);
  });
  it('still refuses a body above 1 MiB', async () => {
    const { client, seen } = await serve(type, res => { res.end('x'.repeat(1048577)); });
    const error = await failure(call(client));
    expect(error).toBeInstanceOf(BrowserError);
    expect(error).toMatchObject({ status: 502, message: expect.stringContaining('KiB limit') });
    expect(seen).toEqual(sent);
  });
  it('still accepts an answer and a refusal that arrive in parts', async () => {
    const good = await serve(type, res => {
      partial(res);
      setTimeout(() => res.end('"data":[]}'), 30);
    });
    await expect(call(good.client)).resolves.toBeDefined();
    expect(good.seen).toEqual(sent);
    const refused = await serve(type, res => {
      res.write('{"ok":false,');
      setTimeout(() => res.end('"error":"no such tab"}'), 30);
    });
    expect(await failure(call(refused.client))).toMatchObject({
      status: 502, message: 'Relay error: no such tab',
    });
    expect(refused.seen).toEqual(sent);
  });
});

describe('BrowserClient.snapshot after the response headers', () => {
  const stages = [
    { part: 'screenshot', type: 'cdp_screenshot', sent: ['page_content', 'cdp_screenshot'] },
    {
      part: 'metrics', type: 'cdp_evaluate',
      sent: ['page_content', 'cdp_screenshot', 'cdp_evaluate'],
    },
  ];
  it.each(stages)('rejects when the caller aborts in the $part body', async ({ type, sent }) => {
    const { client, seen } = await serve(type, partial);
    const controller = new AbortController();
    const headers = onHeaders(type, () => { setTimeout(() => controller.abort(), 50); });
    expectInterrupted(await failure(client.snapshot(5, true, controller.signal)));
    expect(headers).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(sent);
  });
  it.each(stages)('rejects when an abort ends the $part body early', async ({ type, sent }) => {
    const controller = new AbortController();
    const seen = endsEarly(type, () => { setTimeout(() => controller.abort(), 10); });
    const work = new BrowserClient().snapshot(5, true, controller.signal);
    expectInterrupted(await failure(work));
    expect(seen).toEqual(sent);
  });
  it('keeps the readable text when only the screenshot reaches its limit', async () => {
    const { client, seen } = await serve('cdp_screenshot', partial, { rpc: 10000, shot: 400 });
    const headers = onHeaders('cdp_screenshot');
    const shot = await client.snapshot(5, true, new AbortController().signal);
    expect(shot.text).toBe('Readable page text');
    expect(shot.screenshot).toBeUndefined();
    expect(shot.screenshotReason).toMatch(/timed out/);
    expect(headers).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(['page_content', 'cdp_screenshot']);
  });
});
