import { createHash } from 'node:crypto';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { FETCH_MAX_BYTES, webFetch } from '../src/code/tools/web-fetch.js';

const run = (body: Buffer, encoding?: string, truncated = false, type = 'text/html') => {
  const headers: Record<string, string> = { 'content-type': type };
  if (encoding !== undefined) headers['content-encoding'] = encoding;
  return webFetch.run({ url: 'https://example.com/' }, {
    now: () => 0,
    skillRoots: [],
    mcpAllow: [],
    crystal: false,
    lookup: async () => ['93.184.216.34'],
    transport: async () => ({ status: 200, headers, body, truncated }),
  }, new AbortController().signal);
};
const html = (content: string) => Buffer.from(
  `<html><head><title>Page</title></head><body>${content}</body></html>`,
);
const PAGE = html('<p>Grüße</p><p>Second paragraph</p>');
const FORMATS: [string, (body: Buffer) => Buffer][] = [
  ['gzip', body => gzipSync(body)],
  ['br', body => brotliCompressSync(body)],
  ['deflate', body => deflateSync(body)],
];

describe.each(FORMATS)('web_fetch with Content-Encoding %s', (encoding, compress) => {
  it('returns the same title and text as the uncompressed page', async () => {
    const plain = await run(PAGE);
    expect(plain).toMatchObject({ title: 'Page', truncated: false });
    expect(plain.text).toContain('Grüße');
    const mixed = encoding[0].toUpperCase() + encoding.slice(1);
    for (const value of [encoding, encoding.toUpperCase(), mixed]) {
      const result = await run(compress(PAGE), value);
      expect(result).toMatchObject({
        ok: true, title: plain.title, text: plain.text, truncated: false,
      });
    }
  });

  it('honours a charset named in a meta tag of the compressed page', async () => {
    const page = Buffer.concat([
      Buffer.from('<html><head><meta charset="windows-1251"></head><body>'),
      Buffer.from('cff0e8e2e5f2', 'hex'),
      Buffer.from('</body></html>'),
    ]);
    expect(await run(compress(page), encoding)).toMatchObject({ ok: true, text: 'Привет' });
  });

  it('uses at most FETCH_MAX_BYTES of decompressed data', async () => {
    const large = html(`<p>Start</p>${' '.repeat(FETCH_MAX_BYTES * 4)}<p>Far end</p>`);
    expect(await run(compress(large), encoding)).toMatchObject({
      ok: true, title: 'Page', text: 'Page\nStart'.slice(5), truncated: true,
    });
  });

  it('does not report truncation for a page of exactly FETCH_MAX_BYTES', async () => {
    const start = html('<p>Start</p>');
    const page = Buffer.concat([start, Buffer.alloc(FETCH_MAX_BYTES - start.length, ' ')]);
    expect(await run(compress(page), encoding)).toMatchObject({
      ok: true, text: 'Start', truncated: false,
    });
  });

  it('returns the readable start of a body the transport cut off', async () => {
    const entries = Array.from({ length: 1000 }, (_, i) => `Entry ${i}: ${(i * 7919) % 10007}.`);
    const whole = compress(Buffer.from(entries.join('\n')));
    const cut = whole.subarray(0, Math.floor(whole.length / 2));
    const result = await run(cut, encoding, true, 'text/plain');
    expect(result).toMatchObject({ ok: true, truncated: true, bytes: cut.length });
    expect(result.text).toContain('Entry 0: 0.\nEntry 1: 7919.\n');
    expect(result.text).not.toContain('Entry 999:');
  });

  it('refuses a decompressed body that contains a zero byte', async () => {
    const pending = run(compress(html('<p>a\u0000b</p>')), encoding);
    await expect(pending).rejects.toThrow('binary content');
  });

  it('rejects a damaged body', async () => {
    const whole = compress(PAGE);
    const pending = run(whole.subarray(0, whole.length - 10), encoding);
    await expect(pending).rejects.toThrow('could not be decompressed');
  });

  it('describes the body as the transport returned it', async () => {
    const body = compress(PAGE);
    expect(await run(body, encoding)).toMatchObject({
      ok: true, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'),
    });
  });

  it('still reads an empty body as an empty page', async () => {
    expect(await run(Buffer.alloc(0), encoding)).toMatchObject({ ok: true, text: '', bytes: 0 });
  });
});

describe('web_fetch without compression', () => {
  it('treats identity like a missing Content-Encoding header', async () => {
    const plain = await run(PAGE);
    expect(plain).toMatchObject({ ok: true, title: 'Page', bytes: PAGE.length });
    expect(await run(PAGE, 'identity')).toEqual(plain);
    await expect(run(html('a\u0000b'), 'identity')).rejects.toThrow('binary content');
  });
});
