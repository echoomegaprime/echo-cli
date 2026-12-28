import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_SWARM, SwarmClient, SwarmError } from '../src/prime/swarm.js';

// Loopback stand-in for the swarm worker. No real worker or model is called.
const RUN = 'a'.repeat(32);
const PART = `{"run_id":"${RUN}",`;
const LONG = { health: 10000, run: 10000, status: 10000 };
const SHORT = { health: 400, run: 400, status: 400 };
const INTERRUPTED = { status: 499, message: 'Interrupted' };
const TIMED_OUT = {
  status: 504, message: expect.stringMatching(/timed out.*outcome unknown/),
};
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
  return { seen, client: new SwarmClient({ ...DEFAULT_SWARM, baseUrl }, timeouts) };
}
/** Sends the headers and the first part of an answer, then leaves the body open. */
const partial = (res: ServerResponse) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.write(PART);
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
/** Answers with a body that ends early, without a read error, when the request signal ends. */
function endsQuietly() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new TextEncoder().encode(PART));
        init?.signal?.addEventListener('abort', () => stream.close(), { once: true });
      },
    });
    return new Response(body, { status: 200 });
  });
}
const calls = [
  {
    name: 'run', route: 'POST /run',
    call: (c: SwarmClient, s?: AbortSignal) => c.run({ objective: 'Go.' }, s),
  },
  {
    name: 'status', route: `GET /runs/${RUN}`,
    call: (c: SwarmClient, s?: AbortSignal) => c.status(RUN, s),
  },
];
const failure = (work: Promise<unknown>) => work.then(
  () => { throw new Error('the call was expected to reject'); },
  (error: unknown) => error,
);

describe.each(calls)('SwarmClient.$name after the response headers', ({ call, route }) => {
  it('reports a caller abort while the body is being read as Interrupted', async () => {
    const { client, seen } = await serve(partial);
    const controller = new AbortController();
    const headers = onHeaders(() => { setTimeout(() => controller.abort(), 50); });
    const error = await failure(call(client, controller.signal));
    expect(error).toBeInstanceOf(SwarmError);
    expect(error).toMatchObject(INTERRUPTED);
    expect(headers).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([route]);
  });
  it('reports a caller abort before the first body read as Interrupted', async () => {
    const { client, seen } = await serve(partial);
    const controller = new AbortController();
    onHeaders(() => controller.abort());
    const error = await failure(call(client, controller.signal));
    expect(error).toBeInstanceOf(SwarmError);
    expect(error).toMatchObject(INTERRUPTED);
    expect(seen).toEqual([route]);
  });
  it('reports a caller abort that ends the body without a read error as Interrupted', async () => {
    const fetched = endsQuietly();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    const error = await failure(call(new SwarmClient(DEFAULT_SWARM, LONG), controller.signal));
    expect(error).toBeInstanceOf(SwarmError);
    expect(error).toMatchObject(INTERRUPTED);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])('says the outcome is unknown at the limit (signal: %s)', async given => {
    const { client, seen } = await serve(partial, SHORT);
    const headers = onHeaders();
    const error = await failure(call(client, given ? new AbortController().signal : undefined));
    expect(error).toBeInstanceOf(SwarmError);
    expect(error).toMatchObject(TIMED_OUT);
    expect(headers).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([route]);
  });
  it('says the outcome is unknown when the limit ends the body without a read error', async () => {
    const fetched = endsQuietly();
    const error = await failure(call(new SwarmClient(DEFAULT_SWARM, SHORT)));
    expect(error).toBeInstanceOf(SwarmError);
    expect(error).toMatchObject(TIMED_OUT);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
  it('does not call it a time limit when the worker closes the connection', async () => {
    let open: ServerResponse | undefined;
    const { client, seen } = await serve(res => { open = res; partial(res); });
    onHeaders(() => { open?.destroy(); });
    const error = await failure(call(client, new AbortController().signal));
    expect(error).toBeInstanceOf(SwarmError);
    expect(error).toMatchObject({
      status: 504, message: 'Swarm worker response was interrupted',
    });
    expect(seen).toEqual([route]);
  });
  it('still refuses a body above 1 MiB and a complete body that is not JSON', async () => {
    const large = await serve(res => { res.end('x'.repeat(1048577)); });
    expect(await failure(call(large.client))).toMatchObject({
      status: 502, message: expect.stringContaining('1 MiB'),
    });
    expect(large.seen).toEqual([route]);
    const text = await serve(res => { res.end('not json'); });
    expect(await failure(call(text.client, new AbortController().signal))).toMatchObject({
      status: 502, message: expect.stringContaining('unrecognized'),
    });
    expect(text.seen).toEqual([route]);
  });
  it('still accepts a complete answer that arrives in parts', async () => {
    const { client, seen } = await serve(res => {
      partial(res);
      setTimeout(() => res.end('"phase":"independent"}'), 30);
    });
    expect(await call(client)).toMatchObject({ runId: RUN, phase: 'independent' });
    expect(seen).toEqual([route]);
  });
});
