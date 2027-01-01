import { afterEach, describe, expect, it, vi } from 'vitest';

import { BotsClient, BotsError, parseBotUpdate } from '../src/prime/bots.js';

const BOT_ID = '0123456789abcdef0123456789abcdef';

function botResponse(instruction: unknown): Response {
  return new Response(JSON.stringify({ bot_id: BOT_ID, instruction, name: 'helper' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('bot instruction redaction placeholders', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['use [REDACTED] here', 'use [REDACTED PRIVATE KEY] here'])('rejects %s in parseBotUpdate', (instruction) => {
    expect(() => parseBotUpdate({ name: 'renamed', instruction })).toThrow(BotsError);
    try {
      parseBotUpdate({ instruction });
    } catch (error) {
      expect(error).toMatchObject({ status: 400 });
    }
  });

  it('rejects a placeholder before sending a PUT request', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const client = new BotsClient();

    await expect(client.update(BOT_ID, { instruction: 'login with [REDACTED]' })).rejects.toMatchObject({ status: 400 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sends ordinary instruction text exactly and keeps the returned bot redacted', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(botResponse('[REDACTED]'));
    const client = new BotsClient();
    const instruction = ['login with fixture', 'only', 'value'].join(' ');

    const result = await client.update(BOT_ID, { instruction });
    const [url, options] = fetchSpy.mock.calls[0] as [URL, RequestInit];
    expect(new URL(url).pathname).toBe('/v2/bots/' + BOT_ID);
    expect(options.method).toBe('PUT');
    expect(JSON.parse(options.body as string)).toEqual({ instruction });
    expect(result.instruction).toBe('[REDACTED]');
  });

  it('accepts null instructions and updates without an instruction field', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(botResponse(null))
      .mockResolvedValueOnce(botResponse('login with [REDACTED]'));
    const client = new BotsClient();

    await client.update(BOT_ID, { instruction: null });
    await client.update(BOT_ID, { name: 'renamed' });

    expect(JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string)).toEqual({ instruction: null });
    expect(JSON.parse((fetchSpy.mock.calls[1][1] as RequestInit).body as string)).toEqual({ name: 'renamed' });
  });
});
