import { createHash } from 'node:crypto';
import { deflateRawSync, deflateSync } from 'node:zlib';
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

describe('web_fetch with Content-Encoding deflate and no zlib wrapper', () => {
  it('returns the same title and text as the uncompressed page', async () => {
    const plain = await run(PAGE);
    expect(plain).toMatchObject({ title: 'Page', truncated: false });
    expect(plain.text).toContain('Grüße');
    for (const value of ['deflate', 'DEFLATE', 'Deflate']) {
      for (const level of [0, 1, 6, 9]) {
        expect(await run(deflateRawSync(PAGE, { level }), value)).toMatchObject({
          ok: true, title: plain.title, text: plain.text, truncated: false,
        });
      }
    }
  });

  it('describes the body as the transport returned it', async () => {
    const body = deflateRawSync(PAGE);
    expect(await run(body, 'deflate')).toMatchObject({
      ok: true, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'),
    });
  });

  it('uses at most FETCH_MAX_BYTES of decompressed data', async () => {
    const start = html('<p>Start</p>');
    const full = Buffer.concat([start, Buffer.alloc(FETCH_MAX_BYTES - start.length, ' ')]);
    expect(await run(deflateRawSync(full), 'deflate')).toMatchObject({
      ok: true, title: 'Page', text: 'Start', truncated: false,
    });
    const more = Buffer.concat([full, Buffer.from('<p>Far end</p>')]);
    expect(await run(deflateRawSync(more), 'deflate')).toMatchObject({
      ok: true, title: 'Page', text: 'Start', truncated: true,
    });
  });

  it('returns the readable start of a body the transport cut off', async () => {
    const entries = Array.from({ length: 1000 }, (_, i) => `Entry ${i}: ${(i * 7919) % 10007}.`);
    const whole = deflateRawSync(Buffer.from(entries.join('\n')));
    const cut = whole.subarray(0, Math.floor(whole.length / 2));
    const result = await run(cut, 'deflate', true, 'text/plain');
    expect(result).toMatchObject({ ok: true, truncated: true, bytes: cut.length });
    expect(result.text).toContain('Entry 0: 0.\nEntry 1: 7919.\n');
    expect(result.text).not.toContain('Entry 999:');
  });

  it('rejects a body that ends too early without a reported cut', async () => {
    const whole = deflateRawSync(PAGE);
    const pending = run(whole.subarray(0, whole.length - 10), 'deflate');
    await expect(pending).rejects.toThrow('could not be decompressed');
  });

  it('refuses a decompressed body that contains a zero byte', async () => {
    const pending = run(deflateRawSync(html('<p>a\u0000b</p>')), 'deflate');
    await expect(pending).rejects.toThrow('binary content');
  });
});

describe('web_fetch with Content-Encoding deflate in other forms', () => {
  it('rejects a body that is neither form of deflate data', async () => {
    for (const body of [PAGE, Buffer.from('ffffffff', 'hex')]) {
      await expect(run(body, 'deflate')).rejects.toThrow('could not be decompressed');
    }
  });

  it('rejects text whose first bytes pass for a complete deflate block', async () => {
    // Read as deflate data, the block ends inside the space after the second comma.
    const body = Buffer.from('Sorry, this site, is closed today.');
    for (const cut of [false, true]) {
      const pending = run(body, 'deflate', cut, 'text/plain');
      await expect(pending).rejects.toThrow('could not be decompressed');
    }
  });

  it('rejects plain deflate data that other data follows', async () => {
    const body = Buffer.concat([deflateRawSync(PAGE), Buffer.from('more text')]);
    await expect(run(body, 'deflate')).rejects.toThrow('could not be decompressed');
  });

  it('still reads a body with the zlib wrapper', async () => {
    const plain = await run(PAGE);
    for (const options of [{ level: 1 }, { level: 5 }, { level: 6 }, { level: 9 }, { windowBits: 9 }]) {
      expect(await run(deflateSync(PAGE, options), 'deflate')).toMatchObject({
        ok: true, title: plain.title, text: plain.text, truncated: false,
      });
    }
  });

  it('still rejects a zlib wrapper with a wrong checksum', async () => {
    const body = Buffer.from(deflateSync(PAGE));
    body[body.length - 1] ^= 0xff;
    await expect(run(body, 'deflate')).rejects.toThrow('could not be decompressed');
  });
});
