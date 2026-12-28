import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BotsClient, BotsError, DEFAULT_BOTS } from '../src/prime/bots.js';

// Loopback stand-in for the echoBots service. No real service or bot is called.
const BOT = 'a'.repeat(32);
const PART = `{"bot_id":"${BOT}",`;
const LONG = { health: 10000, mutate: 10000, poll: 10000 };
const SHORT = { health: 400, mutate: 400, poll: 400 };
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
  return { seen, client: new BotsClient({ ...DEFAULT_BOTS, baseUrl }, timeouts) };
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
    name: 'get', route: `GET /v2/bots/${BOT}`, uncertain: false, result: { bot_id: BOT },
    call: (c: BotsClient, s?: AbortSignal): Promise<unknown> => c.get(BOT, s),
  },
  {
    name: 'update', route: `PUT /v2/bots/${BOT}`, uncertain: false, result: { bot_id: BOT },
    call: (c: BotsClient, s?: AbortSignal): Promise<unknown> => c.update(BOT, { name: 'New' }, s),
  },
  {
    name: 'remove', route: `DELETE /v2/bots/${BOT}`, uncertain: true,
    result: { botId: BOT, deleted: true },
    call: (c: BotsClient, s?: AbortSignal): Promise<unknown> => c.remove(BOT, s),
  },
];
const failure = (work: Promise<unknown>) => work.then(
  () => { throw new Error('the call was expected to reject'); },
  (error: unknown) => error,
);

describe.each(calls)('BotsClient.$name after the response headers', item => {
  const { call, route, uncertain, result } = item;
  const note = uncertain ? '; outcome unknown' : '';
  const cancelled = {
    status: 499, code: 'cancelled', message: 'Interrupted' + note, outcomeUnknown: uncertain,
  };
  it('reports a caller abort while the body is being read as cancelled', async () => {
    const { client, seen } = await serve(partial);
    const controller = new AbortController();
    const headers = onHeaders(() => { setTimeout(() => controller.abort(), 50); });
    const error = await failure(call(client, controller.signal));
    expect(error).toBeInstanceOf(BotsError);
    expect(error).toMatchObject(cancelled);
    expect(headers).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([route]);
  });
  it('reports a caller abort that ends the body without a read error as cancelled', async () => {
    const fetched = endsQuietly();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    const error = await failure(call(new BotsClient(DEFAULT_BOTS, LONG), controller.signal));
    expect(error).toBeInstanceOf(BotsError);
    expect(error).toMatchObject(cancelled);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
  it('still reports a connection closed by the service as interrupted', async () => {
    let open: ServerResponse | undefined;
    const { client, seen } = await serve(res => { open = res; partial(res); });
    onHeaders(() => { open?.destroy(); });
    const error = await failure(call(client, new AbortController().signal));
    expect(error).toBeInstanceOf(BotsError);
    expect(error).toMatchObject({
      status: 504, code: 'interrupted', outcomeUnknown: uncertain,
      message: 'echoBots service response was interrupted' + note,
    });
    expect(seen).toEqual([route]);
  });
  it('still refuses a complete body that is not JSON', async () => {
    const { client, seen } = await serve(res => { res.end('not json'); });
    const error = await failure(call(client, new AbortController().signal));
    expect(error).toBeInstanceOf(BotsError);
    expect(error).toMatchObject({
      status: 502, code: 'invalid_receipt', outcomeUnknown: uncertain,
    });
    expect(seen).toEqual([route]);
  });
  it('still accepts a complete answer that arrives in parts', async () => {
    const { client, seen } = await serve(res => {
      partial(res);
      setTimeout(() => res.end('"deleted":true}'), 30);
    });
    expect(await call(client)).toMatchObject(result);
    expect(seen).toEqual([route]);
  });
});

// remove has a fixed 35 s limit, so only the calls with a configurable limit are timed here.
describe.each(calls.filter(c => !c.uncertain))('BotsClient.$name at the time limit', item => {
  const { call, route } = item;
  const timedOut = {
    status: 504, code: 'timeout', outcomeUnknown: false,
    message: expect.stringMatching(/timed out.*outcome unknown/),
  };
  it.each([false, true])('says the outcome is unknown (caller signal: %s)', async given => {
    const { client, seen } = await serve(partial, SHORT);
    const headers = onHeaders();
    const error = await failure(call(client, given ? new AbortController().signal : undefined));
    expect(error).toBeInstanceOf(BotsError);
    expect(error).toMatchObject(timedOut);
    expect(headers).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([route]);
  });
  it('says the outcome is unknown when the body ends without a read error', async () => {
    const fetched = endsQuietly();
    const error = await failure(call(new BotsClient(DEFAULT_BOTS, SHORT)));
    expect(error).toBeInstanceOf(BotsError);
    expect(error).toMatchObject(timedOut);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
