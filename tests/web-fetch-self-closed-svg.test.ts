import { describe, expect, it } from 'vitest';
import { pageText } from '../src/code/tools/web-fetch.js';

const words = (html: string) => pageText(html).text.replace(/\s+/g, ' ').trim();
const BLOCK = '<svg viewBox="0 0 1 1"><text>hidden</text><path d="M0 0"/></svg>';

describe('web_fetch self-closed svg tags', () => {
  it.each([
    '<svg/>',
    '<svg />',
    '<SVG/>',
    '<svg class="icon"/>',
    '<svg class="icon" />',
    "<Svg class='icon' hidden/>",
    '<svg width=16 height=16 />',
    '<svg\n  class="icon"\n/>',
    '<svg aria-label="a > b"/>',
    '<svg/><svg class="icon"/> <SVG />',
  ])('keeps the text between %j and a later svg block', icon => {
    expect(words(`<p>Before</p>${icon}<p>Price 42</p>${BLOCK}<p>After</p>`))
      .toBe('Before Price 42 After');
  });

  it('still removes a normal svg block with self-closed children', () => {
    expect(words(`<p>Before</p>${BLOCK}<p>After</p>`)).toBe('Before After');
    expect(words('<p>Before</p><svg><svg/><text>hidden</text></svg><p>After</p>'))
      .toBe('Before After');
  });

  it.each([
    '<svg class=icon/>',
    '<svg aria-label="a/>b">',
    "<svg aria-label='a/>b'>",
  ])('reads %j as an opening tag, as a browser does', tag => {
    expect(words(`<p>Before</p>${tag}<text>hidden</text></svg><p>After</p>`)).toBe('Before After');
  });

  it('still removes noscript blocks', () => {
    expect(words('<p>Before</p><noscript>hidden <svg/> too</noscript><p>After</p>'))
      .toBe('Before After');
    expect(words('<svg/><p>Before</p><noscript>hidden</noscript><p>After</p>'))
      .toBe('Before After');
  });

  it('still returns the page title', () => {
    const html = `<svg/><head><title>Shop</title></head><svg/><p>Price 42</p>${BLOCK}`;
    expect(pageText(html).title).toBe('Shop');
    expect(words(html)).toBe('Price 42');
  });
});
