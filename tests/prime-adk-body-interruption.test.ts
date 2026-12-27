import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AdkClient, AdkError, DEFAULT_ADK } from '../src/prime/agents.js';

// Loopback stand-in for echo-adk-api. No real service or model is called.
const RUN = 'a'.repeat(32);
const LONG = { health: 10000, mutate: 10000, read: 10000 };
const SHORT = { health: 400, mutate: 400, read: 400 };
const servers: Server[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (servers.length) {
    const server = servers.pop()!;
    server.closeAllConnections();
    await new Promise<void>(r => server.close(() => r()));
  }
});
async function serve(answer: (res: ServerResponse) => void, timeouts = LONG) {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => { seen.push(`${req.method} ${req.url}`); answer(res); });
  });
  servers.push(server);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, client: new AdkClient({ ...DEFAULT_ADK, baseUrl }, timeouts) };
}
/** Sends the headers and the first part of an answer, then leaves the body open. */
const partial = (res: ServerResponse) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.write(`{"run_id":"${RUN}",`);
};
/** Calls `arrived` once fetch has the response headers, before the client sees the response. */
function onHeaders(arrived: () => void = () => undefined) {
  const real = globalThis.fetch;
  const hook = vi.fn(arrived);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = await real(input, init);
    hook();
    return response;
  });
  return hook;
}
const calls = [
  {
    name: 'run', route: 'POST /runs',
    call: (c: AdkClient, s?: AbortSignal) => c.run({ agent: 'researcher', prompt: 'Go.' }, s),
  },
  {
    name: 'status', route: `GET /runs/${RUN}`,
    call: (c: AdkClient, s?: AbortSignal) => c.status(RUN, s),
  },
];
const failure = (work: Promise<unknown>) => work.then(
  () => { throw new Error('the call was expected to reject'); },
  (error: unknown) => error,
);

describe.each(calls)('AdkClient.$name after the response headers', ({ call, route }) => {
  it('reports a caller abort while the body is being read as Interrupted', async () => {
    const { client, seen } = await serve(partial);
    const controller = new AbortController();
    const headers = onHeaders(() => { setTimeout(() => controller.abort(), 50); });
    const error = await failure(call(client, controller.signal));
    expect(error).toBeInstanceOf(AdkError);
    expect(error).toMatchObject({ status: 499, message: 'Interrupted' });
    expect(headers).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([route]);
  });
  it('reports a caller abort before the first body read as Interrupted', async () => {
    const { client, seen } = await serve(partial);
    const controller = new AbortController();
    onHeaders(() => controller.abort());
    const error = await failure(call(client, controller.signal));
    expect(error).toBeInstanceOf(AdkError);
    expect(error).toMatchObject({ status: 499, message: 'Interrupted' });
    expect(seen).toEqual([route]);
  });
  it.each([false, true])('says the outcome is unknown at the limit (signal: %s)', async given => {
    const { client, seen } = await serve(partial, SHORT);
    const headers = onHeaders();
    const error = await failure(call(client, given ? new AbortController().signal : undefined));
    expect(error).toBeInstanceOf(AdkError);
    expect(error).toMatchObject({
      status: 504, message: expect.stringContaining('outcome unknown'),
    });
    expect(headers).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([route]);
  });
  it('keeps status 504 when the service closes the connection in the body', async () => {
    let open: ServerResponse | undefined;
    const { client, seen } = await serve(res => { open = res; partial(res); });
    onHeaders(() => { open?.destroy(); });
    const error = await failure(call(client, new AbortController().signal));
    expect(error).toBeInstanceOf(AdkError);
    expect(error).toMatchObject({ status: 504, message: 'Echo ADK response was interrupted' });
    expect(seen).toEqual([route]);
  });
  it('still refuses a body above 1 MiB', async () => {
    const { client, seen } = await serve(res => { res.end('x'.repeat(1048577)); });
    const error = await failure(call(client));
    expect(error).toBeInstanceOf(AdkError);
    expect(error).toMatchObject({ status: 502, message: expect.stringContaining('1 MiB') });
    expect(seen).toEqual([route]);
  });
  it('still accepts an answer and a refusal that arrive in parts', async () => {
    const good = await serve(res => {
      partial(res);
      setTimeout(() => res.end('"status":"queued"}'), 30);
    });
    expect(await call(good.client)).toMatchObject({ runId: RUN, status: 'queued' });
    expect(good.seen).toEqual([route]);
    const refused = await serve(res => {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.write('{"error":"not_found",');
      setTimeout(() => res.end('"message":"absent"}'), 30);
    });
    const error = await failure(call(refused.client));
    expect(error).toMatchObject({ status: 404, code: 'not_found' });
    expect(refused.seen).toEqual([route]);
  });
});
