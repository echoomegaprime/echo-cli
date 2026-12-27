import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserClient, BrowserError } from '../src/prime/browser.js';

const responses = () => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ok: true, data: {} }));

afterEach(() => vi.restoreAllMocks());

describe('BrowserClient.click coordinate validation', () => {
  it('refuses missing and non-numeric coordinates without contacting the relay', async () => {
    const fetch = responses();
    const client = new BrowserClient({ relayUrl: 'http://127.0.0.1:9780' });
    const invalidTargets: { x?: unknown; y?: unknown }[] = [
      {}, { x: null, y: null }, { x: null, y: 1 }, { x: 1, y: null },
      { x: '', y: 1 }, { x: 1, y: '' }, { x: false, y: 1 }, { x: 1, y: false },
      { x: [], y: 1 }, { x: 1, y: [] }, { x: -1, y: 0 }, { x: 0, y: 20001 },
      { x: NaN, y: 0 }, { x: 0, y: Infinity },
    ];

    for (const target of invalidTargets) {
      await expect(client.click(5, target)).rejects.toBeInstanceOf(BrowserError);
      await expect(client.click(5, target)).rejects.toMatchObject({ status: 400 });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('accepts zero and rounds fractional numeric coordinates', async () => {
    const fetch = responses();
    const client = new BrowserClient({ relayUrl: 'http://127.0.0.1:9780' });

    expect(await client.click(5, { x: 0, y: 0 })).toEqual({ tab: 5, clicked: 'point' });
    expect(await client.click(5, { x: 10.6, y: 20.4 })).toEqual({ tab: 5, clicked: 'point' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({ type: 'cdp_click_at', tabId: 5, x: 0, y: 0 });
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toMatchObject({ type: 'cdp_click_at', tabId: 5, x: 11, y: 20 });
  });

  it('keeps text clicks independent of coordinate values', async () => {
    const fetch = responses();
    const client = new BrowserClient({ relayUrl: 'http://127.0.0.1:9780' });

    expect(await client.click(5, { x: null, y: null, text: 'Continue' })).toEqual({ tab: 5, clicked: 'text' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({ type: 'click_text', tabId: 5, text: 'Continue' });
  });
});
