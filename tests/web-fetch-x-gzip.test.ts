import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { FETCH_MAX_BYTES, webFetch } from '../src/code/tools/web-fetch.js';

const run = (body: Buffer, encoding?: string, type = 'text/html') => {
  const headers: Record<string, string> = { 'content-type': type };
  if (encoding !== undefined) headers['content-encoding'] = encoding;
  return webFetch.run({ url: 'https://example.com/' }, {
    now: () => 0,
    skillRoots: [],
    mcpAllow: [],
    crystal: false,
    lookup: async () => ['93.184.216.34'],
    transport: async () => ({ status: 200, headers, body, truncated: false }),
  }, new AbortController().signal);
};
const html = (content: string) => Buffer.from(
  `<html><head><title>Page</title></head><body>${content}</body></html>`,
);
const PAGE = html('<p>Grüße</p><p>Second paragraph</p>');

describe('web_fetch with Content-Encoding x-gzip', () => {
  it('returns the same title and text as the uncompressed page', async () => {
    const plain = await run(PAGE);
    expect(plain).toMatchObject({ title: 'Page', truncated: false });
    expect(plain.text).toContain('Grüße');
    for (const value of ['x-gzip', 'X-GZIP', 'X-Gzip', '  x-gzip ']) {
      expect(await run(gzipSync(PAGE), value)).toMatchObject({
        ok: true, title: plain.title, text: plain.text, truncated: false,
      });
    }
  });

  it('decompresses a plain text body', async () => {
    const body = gzipSync(Buffer.from('First line\nGrüße\n'));
    expect(await run(body, 'x-gzip', 'text/plain')).toMatchObject({
      ok: true, title: null, text: 'First line\nGrüße\n', truncated: false,
    });
  });

  it('describes the body as the transport returned it', async () => {
    const body = gzipSync(PAGE);
    expect(await run(body, 'x-gzip')).toMatchObject({
      ok: true, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'),
    });
  });

  it('uses at most FETCH_MAX_BYTES of decompressed data', async () => {
    const start = html('<p>Start</p>');
    const full = Buffer.concat([start, Buffer.alloc(FETCH_MAX_BYTES - start.length, ' ')]);
    expect(await run(gzipSync(full), 'x-gzip')).toMatchObject({
      ok: true, text: 'Start', truncated: false,
    });
    const more = Buffer.concat([full, Buffer.from('<p>Far end</p>')]);
    expect(await run(gzipSync(more), 'x-gzip')).toMatchObject({
      ok: true, text: 'Start', truncated: true,
    });
  });

  it('rejects a damaged body', async () => {
    const whole = gzipSync(PAGE);
    const pending = run(whole.subarray(0, whole.length - 10), 'x-gzip');
    await expect(pending).rejects.toThrow('could not be decompressed');
  });

  it('refuses a decompressed body that contains a zero byte', async () => {
    const pending = run(gzipSync(html('<p>a\u0000b</p>')), 'x-gzip');
    await expect(pending).rejects.toThrow('binary content');
  });
});
