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
const script = '<script>const open = "<!--"; hiddenCode();</script>';
const style = '<style>.a::before { content: "<!--"; color: red }</style>';
const comment = '<!-- hidden note -->';

describe('web_fetch comment opener inside a script or style', () => {
  it.each([['script', script], ['style', style]])('keeps all text around a %s', (_name, block) => {
    const html = `<p>Before</p>${block}<p>Between</p>${comment}<p>After</p>`;
    expect(pageText(html)).toEqual({ title: null, text: 'Before\n\nBetween\n\nAfter' });
  });

  it('returns the title and the complete text through webFetch', async () => {
    const html = `<html><head>${script}${style}<title>Real title</title></head>`
      + `<body><p>Between</p>${comment}<p>After</p></body></html>`;
    const signal = new AbortController().signal;
    const env = environment(Buffer.from(html));
    const result = await webFetch.run({ url: 'https://example.com/' }, env, signal);
    expect(result).toMatchObject({
      ok: true, title: 'Real title', text: 'Between\n\nAfter', truncated: false,
    });
  });

  it.each([
    '<script>if (s.indexOf("<!--")<0 && s.indexOf("<script")<0) hiddenCode();</script>',
    '<script>const tags = /<!--|<script|<style/; hiddenCode();</script>',
    '<script>const names = "<!-- <script-loader"; hiddenCode();</script>',
    '<script>const empty = "<!-->", tag = "<script>"; hiddenCode();</script>',
    '<script>const empty = "<!--->", tag = "<script>"; hiddenCode();</script>',
  ])('ends a script that opens no nested script at its own closing tag (case %#)', block => {
    const html = `<p>Before</p>${block}<p>Between</p>${comment}<p>After</p>`;
    expect(pageText(html).text).toBe('Before\n\nBetween\n\nAfter');
    expect(pageText(`<head>${block}<title>Real title</title></head><p>Text</p>`))
      .toEqual({ title: 'Real title', text: 'Text' });
  });

  it('ignores a script tag that is only mentioned inside a comment', () => {
    const html = `${script}<p>Between</p><!-- <script> --><p>After</p>`;
    expect(pageText(html).text).toBe('Between\n\nAfter');
  });

  it('hides the rest of the page after a comment or script that never closes', () => {
    expect(pageText(`<p>Hi</p>${script}<p>Mid</p><!-- SECRET`).text).toBe('Hi\n\nMid');
    expect(pageText(`<p>Hi</p><script>"<!--"; SECRET ${comment}<p>x</p>`).text).toBe('Hi');
  });

  it.each([
    `<scr${comment}ipt>SECRET</script><p>Hi</p>`,
    '<!-<script>x</script>- SECRET --><p>Hi</p>',
    '<!-<style>x</style>- SECRET --><p>Hi</p>',
  ])('removes a block formed only after an inner block is removed (case %#)', html => {
    expect(pageText(html).text).toBe('Hi');
  });

  it('removes a commented script that writes another script', () => {
    const html = '<script><!--\ndocument.write("<script src=\'a.js\'></script>"); SECRET\n//-->'
      + '</script><p>After</p>';
    expect(pageText(html).text).toBe('After');
  });

  it.each([
    '<textarea><style>example CSS</textarea>',
    '<textarea rows="2"><script>example code</textarea>',
    '<textarea><!-- example</textarea>',
    '<title><style>example</title>',
    '<div title="<style>">example</div>',
    "<div title='<script>'>example</div>",
    script,
    style,
  ])('keeps the text after a template that shows a tag as plain text (case %#)', content => {
    const html = `<p>Before</p><template>${content}</template><p>Between</p>${comment}<p>After</p>`;
    expect(pageText(html)).toEqual({ title: null, text: 'Before\n\nBetween\n\nAfter' });
    expect(pageText(`<template>${content}</template><p>After</p>`).text).toBe('After');
  });

  it('removes a whole template whose script or text area mentions its closing tag', () => {
    for (const tag of ['script', 'style', 'textarea']) {
      const html = `<template><${tag}></template></${tag}> SECRET</template><p>After</p>`;
      expect(pageText(html).text).toBe('After');
    }
  });

  it('removes a whole template whose comment mentions its closing tag', () => {
    const html = '<template><!-- </template> --> SECRET</template><p>After</p>';
    expect(pageText(html).text).toBe('After');
  });
});
