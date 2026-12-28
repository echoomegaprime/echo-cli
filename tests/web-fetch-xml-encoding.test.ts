import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { webFetch } from '../src/code/tools/web-fetch.js';

const environment = (body: Buffer, contentType: string) => ({
  now: () => 0,
  skillRoots: [],
  mcpAllow: [],
  crystal: false,
  lookup: async () => ['93.184.216.34'],
  transport: async () => ({
    status: 200, headers: { 'content-type': contentType }, body, truncated: false,
  }),
});
const run = (body: Buffer, contentType: string) => webFetch.run(
  { url: 'https://example.com/feed' }, environment(body, contentType), new AbortController().signal,
);
const CYRILLIC = Buffer.from('cff0e8e2e5f2', 'hex');
const feed = (declaration: string, title: Buffer) => Buffer.concat([
  Buffer.from(`${declaration}\n<rss><title>`), title, Buffer.from('</title></rss>'),
]);
const declared = (encoding: string) => `<?xml version="1.0" encoding=${encoding}?>`;
const XML_TYPES = ['application/rss+xml', 'application/atom+xml', 'application/xml', 'text/xml'];

describe('web_fetch XML declaration encoding', () => {
  it.each(XML_TYPES)('decodes %s with the encoding its declaration names', async type => {
    const latin1 = await run(feed(declared('"ISO-8859-1"'), Buffer.from('Grüße', 'latin1')), type);
    expect(latin1).toMatchObject({ ok: true, title: null });
    expect(latin1.text).toContain('<title>Grüße</title>');
    expect(latin1.text).not.toContain('�');
    const cyrillic = await run(feed(declared('"windows-1251"'), CYRILLIC), type);
    expect(cyrillic).toMatchObject({ ok: true, title: null });
    expect(cyrillic.text).toContain('<title>Привет</title>');
    expect(cyrillic.text).not.toContain('�');
  });

  it.each(['"windows-1251"', "'windows-1251'", '"WINDOWS-1251"', "'Windows-1251'"])(
    'recognises the encoding name written as %s', async encoding => {
      const result = await run(feed(declared(encoding), CYRILLIC), 'application/xml');
      expect(result.text).toContain('<title>Привет</title>');
    },
  );

  it('lets a supported header charset win, and only a supported one', async () => {
    const utf8 = feed(declared('"windows-1251"'), Buffer.from('Grüße'));
    const header = await run(utf8, 'application/rss+xml; charset=utf-8');
    expect(header.text).toContain('<title>Grüße</title>');
    const legacy = feed(declared('"windows-1251"'), CYRILLIC);
    const unknown = await run(legacy, 'application/rss+xml; charset=not-a-real-encoding');
    expect(unknown.text).toContain('<title>Привет</title>');
  });

  it.each([
    '<?xml version="1.0"?>',
    '<!-- no declaration -->',
    '<?xml version="1.0"?><note encoding="windows-1251"/>',
    declared('"not-a-real-encoding"'),
    declared('"UTF-16"'),
    declared('"utf-16le"'),
    declared('"UTF-16BE"'),
    declared('"ISO-10646-UCS-2"'),
    `﻿${declared('"windows-1251"')}`,
  ])('still reads UTF-8 bytes as UTF-8 after %s', async declaration => {
    const result = await run(feed(declaration, Buffer.from('Grüße')), 'application/xml');
    expect(result).toMatchObject({ ok: true, title: null });
    expect(result.text).toContain('<title>Grüße</title>');
  });

  it('keeps the HTML meta charset and ignores a declaration outside XML types', async () => {
    const page = Buffer.concat([
      Buffer.from('<html><head><meta charset="windows-1251"></head><body>'),
      CYRILLIC,
      Buffer.from('</body></html>'),
    ]);
    await expect(run(page, 'text/html')).resolves.toMatchObject({ text: 'Привет' });
    const utf8 = feed(declared('"windows-1251"'), Buffer.from('Grüße'));
    expect((await run(utf8, 'text/html')).text).toContain('Grüße');
    expect((await run(utf8, 'text/plain')).text).toContain('Grüße');
  });

  it('describes the raw body bytes', async () => {
    const body = feed(declared('"windows-1251"'), CYRILLIC);
    const result = await run(body, 'application/rss+xml');
    expect(result.text).toContain('Привет');
    expect(result.bytes).toBe(body.length);
    expect(result.sha256).toBe(createHash('sha256').update(body).digest('hex'));
  });
});
