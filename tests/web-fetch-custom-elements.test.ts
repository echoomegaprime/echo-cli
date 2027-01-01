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
const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim();
const words = (html: string) => squeeze(pageText(html).text);
const bothCases = (names: string[]) => names.flatMap(name => [name, name.toUpperCase()]);
const CUSTOM = bothCases([
  'script-loader', 'style-guide', 'template-card', 'noscript-note', 'svg-icon',
]);
const REAL = bothCases(['script', 'style', 'template', 'noscript', 'svg']);
const MENU = '<p>Menu</p><svg-icon name="clock"></svg-icon><p>Opening hours</p>'
  + '<svg viewBox="0 0 1 1"><text>hidden</text></svg><p>End</p>';

describe('web_fetch custom elements named like a hidden element', () => {
  it('keeps the text between an empty svg-icon and a later svg', () => {
    expect(words(MENU)).toBe('Menu Opening hours End');
  });

  it.each(CUSTOM)('keeps the text in and after %s up to the end of the page', name => {
    expect(words(`<${name}>Own text</${name}><p>Two</p>`)).toBe('Own text Two');
    expect(words(`<p>One</p><${name} kind="a"></${name}><p>Two</p>`)).toBe('One Two');
  });

  it.each(CUSTOM)('keeps the text of %s and still hides the real element after it', name => {
    const real = name.split('-')[0];
    const html = `<p>One</p><${name}\n kind="a">Own text</${name}><p>Two</p>`
      + `<${real}>hidden</${real}><p>Three</p>`;
    expect(words(html)).toBe('One Own text Two Three');
  });

  it.each(['script-loader', 'style-guide', 'template-card'])(
    'ends a real template that holds a %s at its own closing tag', name => {
      const html = `<template><${name}>hidden</${name}></template><p>After</p>`;
      expect(words(html)).toBe('After');
    },
  );

  it.each(REAL)('still removes a real %s with its content', name => {
    for (const rest of ['', ' class="a"', '\n', '\n  class="a"\n']) {
      const html = `<p>Before</p><${name}${rest}>hidden</${name}><p>After</p>`;
      expect(words(html)).toBe('Before After');
    }
  });

  it('returns the same complete text through webFetch', async () => {
    const html = `<html><body><style-guide>Colours</style-guide>${MENU}</body></html>`;
    const signal = new AbortController().signal;
    const env = environment(Buffer.from(html));
    const result = await webFetch.run({ url: 'https://example.com/' }, env, signal);
    expect(result).toMatchObject({ ok: true, text: pageText(html).text });
    expect(squeeze(String(result.text))).toBe('Colours Menu Opening hours End');
  });
});
