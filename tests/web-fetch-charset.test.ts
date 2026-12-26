import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { webFetch } from '../src/code/tools/web-fetch.js';

const environment = (body: Buffer, contentType: string) => ({
  now: () => 0,
  skillRoots: [],
  mcpAllow: [],
  crystal: false,
  lookup: async () => ['93.184.216.34'],
  transport: async () => ({ status: 200, headers: { 'content-type': contentType }, body, truncated: false }),
});
const run = (body: Buffer, contentType: string) => webFetch.run({ url: 'https://example.com/' }, environment(body, contentType), new AbortController().signal);
const windows1251 = (prefix: string, title: string, text: string) => Buffer.concat([
  Buffer.from(prefix),
  Buffer.from(title, 'hex'),
  Buffer.from('</title></head><body>'),
  Buffer.from(text, 'hex'),
  Buffer.from('</body></html>'),
]);

describe('web_fetch charset decoding', () => {
  it('decodes a legacy charset from the Content-Type header for HTML and plain text', async () => {
    const latin1 = Buffer.from('<html><head><title>Grüße</title></head><body>café</body></html>', 'latin1');
    const cyrillic = Buffer.from('Привет', 'utf8');
    await expect(run(latin1, 'text/html; charset="ISO-8859-1"')).resolves.toMatchObject({ title: 'Grüße', text: 'café' });
    await expect(run(Buffer.from('cff0e8e2e5f2', 'hex'), 'text/plain; charset=windows-1251')).resolves.toMatchObject({ title: null, text: 'Привет' });
    expect(cyrillic).toBeInstanceOf(Buffer);
  });

  it('uses an HTML meta charset when the header has no charset', async () => {
    const body = windows1251('<html><head><meta charset="windows-1251"><title>', 'cff0e8e2e5f2', 'c4ee20f1e2e8e4e0ede8ff');
    await expect(run(body, 'text/html')).resolves.toMatchObject({ title: 'Привет', text: 'До свидания' });
  });

  it('uses a Content-Type meta declaration and gives the header precedence', async () => {
    const body = windows1251('<html><head><meta http-equiv="Content-Type" content="text/html; charset=windows-1251"><title>', 'cff0e8e2e5f2', 'c4ee20f1e2e8e4e0ede8ff');
    await expect(run(body, 'text/html')).resolves.toMatchObject({ title: 'Привет', text: 'До свидания' });
    const utf8 = Buffer.from('<html><head><meta charset="windows-1251"><title>Grüße</title></head><body>café</body></html>', 'utf8');
    await expect(run(utf8, 'text/html; charset=utf-8')).resolves.toMatchObject({ title: 'Grüße', text: 'café' });
  });

  it('falls back to UTF-8 for absent and unknown charsets and preserves raw-body metadata', async () => {
    const body = Buffer.from('<p>café</p>', 'utf8');
    const result = await run(body, 'text/html; charset=not-a-real-encoding');
    expect(result).toMatchObject({ ok: true, title: null, text: 'café', bytes: body.length, content_type: 'text/html' });
    expect(result.sha256).toBe(createHash('sha256').update(body).digest('hex'));
  });

  it('still refuses bodies containing a NUL byte', async () => {
    await expect(run(Buffer.from('<p>bad\0text</p>'), 'text/plain; charset=iso-8859-1')).rejects.toThrow('binary content');
  });
});
