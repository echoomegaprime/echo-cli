import { describe, expect, it } from 'vitest';
import { pageText, webFetch } from '../src/code/tools/web-fetch.js';

const environment = (body: Buffer) => ({
  now: () => 0,
  skillRoots: [],
  mcpAllow: [],
  crystal: false,
  lookup: async () => ['93.184.216.34'],
  transport: async () => ({
    status: 200, headers: { 'content-type': 'text/html' }, body, truncated: false,
  }),
});
const comment = '<!-- note -->';
const forms = ['<!-->', '<!--->', '<!-- note --!>'];

describe('web_fetch comments that close in a short or malformed form', () => {
  it.each(forms)('keeps the text after %s', form => {
    expect(pageText(`<p>Before</p>${form}<p>After</p>`))
      .toEqual({ title: null, text: 'Before\n\nAfter' });
    expect(pageText(`<p>Before</p>${form}<p>Between</p>${comment}<p>After</p>`))
      .toEqual({ title: null, text: 'Before\n\nBetween\n\nAfter' });
  });

  it.each(forms)('reads %s exactly like an ordinary comment in the same place', form => {
    const pages = [
      (mark: string) => `<head>${mark}<title>Shop</title></head><p>Text</p>`,
      (mark: string) => `<title>Big ${mark}shop</title><p>Text</p>`,
      (mark: string) => `<p>un${mark}likely</p><pre>  a${mark}\n    b</pre>`,
      (mark: string) => `<template>${mark}<p>SECRET</p></template><p>After</p>${comment}`,
      (mark: string) => `<!-${mark}- SECRET --><p>After</p>`,
    ];
    for (const page of pages) expect(pageText(page(form))).toEqual(pageText(page(comment)));
    expect(pageText(pages[0](form))).toEqual({ title: 'Shop', text: 'Text' });
  });

  it('returns the title and the complete text through webFetch', async () => {
    const html = `<html><head>${forms[0]}<title>Real title</title></head><body><p>One</p>`
      + `${forms[1]}<p>Two</p>${forms[2]}<p>Three</p></body></html>`;
    const signal = new AbortController().signal;
    const env = environment(Buffer.from(html));
    const result = await webFetch.run({ url: 'https://example.com/' }, env, signal);
    expect(result).toMatchObject({
      ok: true, title: 'Real title', text: 'One\n\nTwo\n\nThree', truncated: false,
    });
  });

  it.each(['<!-- SECRET', '<!-- SECRET --', '<!-- SECRET --!', '<!-- SECRET --! > SECRET'])(
    'hides the rest of the page after %s', open => {
      expect(pageText(`<p>Hi</p>${open}`).text).toBe('Hi');
    },
  );

  it.each([
    '<!-- > SECRET -->',
    '<!-- -> SECRET -->',
    '<!-- a -> SECRET -->',
    '<!-- a -- > SECRET -->',
  ])('hides the whole ordinary comment %s', ordinary => {
    expect(pageText(`<p>Before</p>${ordinary}<p>After</p>`).text).toBe('Before\n\nAfter');
  });

  it.each(forms)('ends a script that mentions %s at its own closing tag', form => {
    const html = `<p>Before</p><script>const mark = "${form}"; SECRET</script><p>After</p>`;
    expect(pageText(html).text).toBe('Before\n\nAfter');
  });

  it.each([
    `<!-${comment}-> SECRET -->`,
    `<!-${comment}--> SECRET -->`,
    `<!-${comment}- a --!> SECRET -->`,
    '<!--<style></style>> SECRET',
    '<!-- SECRET --!<style></style>> SECRET',
  ])('hides a comment formed only after an inner block is removed (case %#)', html => {
    expect(pageText(`<p>Hi</p>${html}`).text).toBe('Hi');
  });
});
