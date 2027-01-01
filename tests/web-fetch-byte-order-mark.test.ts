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
  { url: 'https://example.com/' }, environment(body, contentType), new AbortController().signal,
);
const MARK = Buffer.from('efbbbf', 'hex');
const CYRILLIC = Buffer.from('cff0e8e2e5f2', 'hex');
const marked = (text: string) => Buffer.concat([MARK, Buffer.from(text)]);
const page = (meta: string) =>
  `<html><head>${meta}<title>Grüße</title></head><body>café</body></html>`;
const httpEquiv = (charset: string) =>
  `<meta http-equiv="Content-Type" content="text/html; charset=${charset}">`;

describe('web_fetch UTF-8 byte-order mark', () => {
  it.each(['iso-8859-1', 'windows-1252', 'utf-16le', 'utf-8'])(
    'wins over the header charset %s for HTML and plain text', async charset => {
      const html = await run(marked(page('')), `text/html; charset=${charset}`);
      expect(html).toMatchObject({ ok: true, title: 'Grüße' });
      expect(html.text).toBe('café');
      const plain = await run(marked('Grüße\ncafé'), `text/plain; charset=${charset}`);
      expect(plain).toMatchObject({ ok: true, title: null });
      expect(plain.text).toBe('Grüße\ncafé');
    },
  );

  it.each(['<meta charset="windows-1251">', httpEquiv('windows-1251')])(
    'wins over %s', async meta => {
      const result = await run(marked(page(meta)), 'text/html');
      expect(result.title).toBe('Grüße');
      expect(result.text).toBe('café');
    },
  );

  it('does not let a body with a zero byte through', async () => {
    await expect(run(marked('bad\0text'), 'text/plain')).rejects.toThrow('binary content');
  });
});

describe('web_fetch meta charset naming UTF-16', () => {
  it.each(['utf-16', 'utf-16le', 'UTF-16BE'])('reads a page naming %s as UTF-8', async charset => {
    for (const meta of [`<meta charset="${charset}">`, httpEquiv(charset)]) {
      const result = await run(Buffer.from(page(meta)), 'text/html');
      expect(result).toMatchObject({ ok: true, title: 'Grüße', text: 'café' });
    }
  });
});

describe('web_fetch charsets without a byte-order mark', () => {
  it('still uses the header charset, then the meta charset', async () => {
    const latin1 = Buffer.from(page('<meta charset="utf-16">'), 'latin1');
    await expect(run(latin1, 'text/html; charset=iso-8859-1')).resolves
      .toMatchObject({ title: 'Grüße', text: 'café' });
    const cyrillic = Buffer.concat([
      Buffer.from('<html><head><meta charset="windows-1251"><title>'), CYRILLIC,
      Buffer.from('</title></head><body>'), CYRILLIC, Buffer.from('</body></html>'),
    ]);
    await expect(run(cyrillic, 'text/html')).resolves
      .toMatchObject({ title: 'Привет', text: 'Привет' });
  });

  it('still follows an XML declaration unless it names UTF-16', async () => {
    const legacy = Buffer.concat([
      Buffer.from('<?xml version="1.0" encoding="windows-1251"?><a>'), CYRILLIC,
      Buffer.from('</a>'),
    ]);
    expect((await run(legacy, 'application/xml')).text).toContain('<a>Привет</a>');
    const utf8 = Buffer.from('<?xml version="1.0" encoding="utf-16"?><a>Grüße</a>');
    expect((await run(utf8, 'application/xml')).text).toContain('<a>Grüße</a>');
  });
});
