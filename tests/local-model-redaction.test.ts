import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalModel } from '../src/code/model.js';

const messages = [{ role: 'user' as const, content: 'reply' }];
const reply = (content: string) => new Response(JSON.stringify({ done: true, message: { content } }));
const modelReply = (action: unknown) => JSON.stringify(action);

afterEach(() => vi.unstubAllGlobals());

describe('LocalModel redaction', () => {
  it('keeps a final action valid while redacting quoted and unquoted secrets', async () => {
    const fakeKey = 'sk-' + 'x'.repeat(16);
    vi.stubGlobal('fetch', vi.fn(async () => reply(modelReply({
      action: 'final', content: `before password = "quoted value" and api_key: ${fakeKey}\nafter`,
    }))));

    await expect(new LocalModel('http://127.0.0.1:11434', 'local').next(messages)).resolves.toEqual({
      action: 'final', content: 'before password = "[REDACTED]" and api_key: [REDACTED]\nafter',
    });
  });

  it('redacts the whole quoted secret when it contains an escaped quote', async () => {
    const content = String.raw`before password = "first\"second" and secret: 'third\'fourth\\' after "kept"`;
    vi.stubGlobal('fetch', vi.fn(async () => reply(modelReply({ action: 'final', content }))));

    await expect(new LocalModel('http://127.0.0.1:11434', 'local').next(messages)).resolves.toEqual({
      action: 'final', content: `before password = "[REDACTED]" and secret: '[REDACTED]' after "kept"`,
    });
  });

  it('redacts nested string arguments without changing tool names or surrounding words', async () => {
    const fakeKey = 'sk-' + 'y'.repeat(16);
    vi.stubGlobal('fetch', vi.fn(async () => reply(modelReply({
      action: 'tools', calls: [
        { tool: 'web_search', args: { query: 'before password: "quoted value" after', nested: { text: `before ${fakeKey} after` } } },
        { tool: 'lookup', args: { query: 'ordinary words' } },
      ],
    }))));

    await expect(new LocalModel('http://127.0.0.1:11434', 'local').next(messages)).resolves.toEqual({
      action: 'tools', calls: [
        { tool: 'web_search', args: { query: 'before password: "[REDACTED]" after', nested: { text: 'before [REDACTED] after' } } },
        { tool: 'lookup', args: { query: 'ordinary words' } },
      ],
    });
  });

  it('redacts a secret ending at a line break while preserving the next line', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(modelReply({
      action: 'tool', tool: 'note', args: { text: 'before password = plain-value\nwhole next line' },
    }))));

    await expect(new LocalModel('http://127.0.0.1:11434', 'local').next(messages)).resolves.toEqual({
      action: 'tool', tool: 'note', args: { text: 'before password = [REDACTED]\nwhole next line' },
    });
  });

  it('leaves ordinary actions unchanged and rejects invalid replies', async () => {
    const fetch = vi.fn(async () => reply(modelReply({ action: 'final', content: 'ordinary words' })));
    vi.stubGlobal('fetch', fetch);
    await expect(new LocalModel('http://127.0.0.1:11434', 'local').next(messages)).resolves.toEqual({ action: 'final', content: 'ordinary words' });

    fetch.mockResolvedValueOnce(reply('not json'));
    await expect(new LocalModel('http://127.0.0.1:11434', 'local').next(messages)).rejects.toThrow(/invalid action/);
    fetch.mockResolvedValueOnce(reply(modelReply({ action: 'unsupported', content: 'ordinary words' })));
    await expect(new LocalModel('http://127.0.0.1:11434', 'local').next(messages)).rejects.toThrow(/invalid action/);
  });
});
