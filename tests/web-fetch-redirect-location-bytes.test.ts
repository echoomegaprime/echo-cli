import { describe, expect, it, vi } from 'vitest';
import { webFetch } from '../src/code/tools/web-fetch.js';
import type { FetchResponse, ToolEnvironment } from '../src/code/tools/types.js';
import { ToolRefused } from '../src/code/tools/types.js';

const response = (status: number, headers: Record<string, string> = {}): FetchResponse => ({
  status, headers: { 'content-type': 'text/html', ...headers }, body: Buffer.from('<p>ok</p>'), truncated: false,
});

const fixture = () => {
  const lookup = vi.fn(async (_hostname: string) => ['93.184.216.34']);
  const transport = vi.fn(async (_url: URL, _address: string, _signal: AbortSignal, _maxBytes: number) => response(200));
  const env: ToolEnvironment = { lookup, transport, skillRoots: [], mcpAllow: [], crystal: false, now: () => 0 };
  return { env, lookup, transport };
};

const signal = () => new AbortController().signal;

describe('web_fetch redirect Location byte decoding', () => {
  it('encodes valid UTF-8 bytes once for absolute and relative paths and queries', async () => {
    const f = fixture();
    f.transport
      .mockResolvedValueOnce(response(302, { location: 'https://example.org/cafÃ©?q=naÃ¯ve' }))
      .mockResolvedValueOnce(response(302, { location: '/cafÃ©?q=naÃ¯ve' }))
      .mockResolvedValueOnce(response(200));

    const result = await webFetch.run({ url: 'https://example.com/start' }, f.env, signal());

    expect(result).toMatchObject({ url: 'https://example.org/caf%C3%A9?q=na%C3%AFve', redirects: 2 });
    expect(f.transport.mock.calls.map(([url]) => url.toString())).toEqual([
      'https://example.com/start',
      'https://example.org/caf%C3%A9?q=na%C3%AFve',
      'https://example.org/caf%C3%A9?q=na%C3%AFve',
    ]);
  });

  it('preserves ASCII and already percent-encoded Location values', async () => {
    const f = fixture();
    f.transport
      .mockResolvedValueOnce(response(302, { location: '/caf%C3%A9?x=1' }))
      .mockResolvedValueOnce(response(200));

    const result = await webFetch.run({ url: 'https://example.com/start' }, f.env, signal());

    expect(result).toMatchObject({ url: 'https://example.com/caf%C3%A9?x=1', redirects: 1 });
    expect(f.transport.mock.calls[1][0].toString()).toBe('https://example.com/caf%C3%A9?x=1');
  });

  it('keeps invalid UTF-8 byte text on the existing URL path', async () => {
    const f = fixture();
    f.transport
      .mockResolvedValueOnce(response(302, { location: '/caf\u00e9' }))
      .mockResolvedValueOnce(response(200));

    await webFetch.run({ url: 'https://example.com/start' }, f.env, signal());

    expect(f.transport.mock.calls[1][0].toString()).toBe('https://example.com/caf%C3%A9');
  });

  it('validates a decoded redirect target before requesting it', async () => {
    const f = fixture();
    f.transport.mockResolvedValueOnce(response(302, { location: 'http://127.0.0.1/cafÃ©' }));

    await expect(webFetch.run({ url: 'https://example.com/start' }, f.env, signal())).rejects.toBeInstanceOf(ToolRefused);
    expect(f.transport).toHaveBeenCalledTimes(1);
    expect(f.lookup).toHaveBeenCalledExactlyOnceWith('example.com');
  });
});
