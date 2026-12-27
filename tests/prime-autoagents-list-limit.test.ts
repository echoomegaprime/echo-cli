import { describe, expect, it } from 'vitest';
import { AutoAgents, type ToolContext } from '../src/code/tools/autoagents.js';
import type { BotsClient } from '../src/prime/bots.js';

type Row = Record<string, unknown>;
const BOT = 'b'.repeat(32);
const ctx: ToolContext = { owner: true, prompt: 'Show my bots' };
const hex = (n: number) => n.toString(16).padStart(32, '0');
const makeBots = (count: number, extra: Row = {}): Row[] =>
  Array.from({ length: count }, (_, i) => ({ bot_id: hex(i), name: `bot-${i}`, ...extra }));
const makeMessages = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ message_id: hex(i), role: 'bot', text: `note ${i}` }));

function service(rows: { bots?: Row[]; messages?: Row[] }) {
  const bots = {
    list: async () => ({ bots: rows.bots ?? [] }),
    messages: async (botId: string, options: { limit: number }) =>
      ({ botId, messages: (rows.messages ?? []).slice(0, options.limit) }),
  } as unknown as BotsClient;
  const auto = new AutoAgents({ bots });
  return {
    list: async (args: Row) =>
      await auto.listBots(args, ctx) as { bots: Row[]; truncated: boolean },
    messages: async (args: Row) =>
      await auto.botMessages({ bot_id: BOT, ...args }, ctx) as { messages: Row[] },
  };
}

describe('list_bots and bot_messages limits', () => {
  it('returns every bot past the fortieth, in order, when the limit allows it', async () => {
    const bots = makeBots(45);
    const result = await service({ bots }).list({ limit: 50 });
    expect(result.bots).toEqual(bots);
    expect(result.truncated).toBe(false);
  });

  it('returns the first 50 of 60 bots and reports the rest as truncated', async () => {
    const bots = makeBots(60);
    const result = await service({ bots }).list({ limit: 50 });
    expect(result.bots).toEqual(bots.slice(0, 50));
    expect(result.truncated).toBe(true);
  });

  it('returns every message past the fortieth, in order', async () => {
    const messages = makeMessages(45);
    expect((await service({ messages }).messages({ limit: 50 })).messages).toEqual(messages);
  });

  it('keeps the default of 20 bots', async () => {
    const bots = makeBots(21);
    const result = await service({ bots }).list({});
    expect(result.bots).toEqual(bots.slice(0, 20));
    expect(result.truncated).toBe(true);
    expect((await service({ bots: makeBots(20) }).list({})).truncated).toBe(false);
  });

  it('refuses a limit of 51', async () => {
    const s = service({ bots: makeBots(1), messages: makeMessages(1) });
    await expect(s.list({ limit: 51 })).rejects.toMatchObject({ status: 400 });
    await expect(s.messages({ limit: 51 })).rejects.toMatchObject({ status: 400 });
  });

  it('redacts records after the fortieth', async () => {
    const value = 'placeholder-value', leak = 'password=' + value;
    const bots = makeBots(45), messages = makeMessages(45);
    bots[44].name = leak;
    messages[44].text = leak;
    const s = service({ bots, messages });
    const listed = await s.list({ limit: 50 }), page = await s.messages({ limit: 50 });
    expect(listed.bots[44].name).toBe('password=[REDACTED]');
    expect(page.messages[44].text).toBe('password=[REDACTED]');
    expect(JSON.stringify([listed, page])).not.toContain(value);
  });

  it('keeps the overall size bound and reports the cut for large records', async () => {
    const bots = makeBots(50, { instruction: 'x'.repeat(2000) });
    const result = await service({ bots }).list({ limit: 50 });
    expect(JSON.stringify(result).length).toBeLessThan(20000);
    expect(result.truncated).toBe(true);
  });
});
