import { describe, expect, it } from 'vitest';
import { ToolRefused } from '../src/code/tools/types.js';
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
const run = (body: Buffer | string, contentType: string) => webFetch.run(
  { url: 'https://example.com/data' },
  environment(Buffer.from(body), contentType),
  new AbortController().signal,
);
const JSON_BODY = '{"title":"<b>Grüße</b> &amp; more"}';
const XML_BODY = '<?xml version="1.0"?>\n<note><title>Grüße &amp; more</title></note>';
const OFFICE = 'application/vnd.openxmlformats-officedocument';

describe('web_fetch JSON and XML types named by their ending', () => {
  it.each([
    'application/geo+json',
    'application/problem+json',
    'application/vnd.api+json',
    'application/ld+json',
    'application/json',
  ])('reads %s as JSON text', async type => {
    await expect(run(JSON_BODY, type)).resolves.toMatchObject({
      ok: true, title: null, text: JSON_BODY, content_type: type,
    });
  });

  it.each([
    'application/rdf+xml',
    'application/soap+xml',
    'application/rss+xml',
    'application/xml',
  ])('reads %s as XML text', async type => {
    await expect(run(XML_BODY, type)).resolves.toMatchObject({
      ok: true, title: null, text: XML_BODY, content_type: type,
    });
  });

  it.each([
    ['Application/GEO+JSON', 'Application/GEO+JSON'],
    ['application/problem+json; charset=utf-8', 'application/problem+json'],
    ['application/vnd.api+json ; ext="a;b"', 'application/vnd.api+json'],
    ['application/geo+json;profile="https://example.com/html"', 'application/geo+json'],
    ['application/vnd.html+json', 'application/vnd.html+json'],
  ])('reads the header %s unchanged as text', async (header, type) => {
    await expect(run(JSON_BODY, header)).resolves.toMatchObject({
      ok: true, title: null, text: JSON_BODY, content_type: type,
    });
  });

  it.each(['application/rdf+xml', 'APPLICATION/SOAP+XML ; action="x"'])(
    'decodes %s with the encoding its declaration names', async type => {
      const body = Buffer.concat([
        Buffer.from('<?xml version="1.0" encoding="windows-1251"?><title>'),
        Buffer.from('cff0e8e2e5f2', 'hex'),
        Buffer.from('</title>'),
      ]);
      const result = await run(body, type);
      expect(result).toMatchObject({ ok: true, title: null });
      expect(result.text).toContain('<title>Привет</title>');
    },
  );

  it('still reads XHTML as a web page', async () => {
    const page = '<html><head><title>Name</title></head><body><p>Text</p></body></html>';
    await expect(run(page, 'application/xhtml+xml; charset=utf-8')).resolves.toMatchObject({
      ok: true, title: 'Name', text: 'Text', content_type: 'application/xhtml+xml',
    });
  });

  it.each([
    'application/pdf',
    'application/octet-stream',
    'application/zip',
    `${OFFICE}.wordprocessingml.document`,
    `${OFFICE}.spreadsheetml.sheet`,
    'application/octet-stream; name=data+json',
    'application/pdf; profile="a;b+xml"',
    'application/pdf;type=application/rdf+xml',
    'application/octet-stream ; type=application/geo+json; q=1',
  ])('refuses %s', async type => {
    await expect(run(JSON_BODY, type)).rejects.toBeInstanceOf(ToolRefused);
  });

  it.each(['application/geo+json', 'application/rdf+xml'])(
    'refuses a NUL byte in %s', async type => {
      await expect(run('{"a":"\0"}', type)).rejects.toBeInstanceOf(ToolRefused);
    },
  );
});
