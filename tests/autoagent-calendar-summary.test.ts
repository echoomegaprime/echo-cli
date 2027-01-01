import { describe, expect, it } from 'vitest';
import { AutoAgents } from '../src/code/tools/autoagents.js';

const budget = { max_calls: 10, max_cost_usd: 0, max_wall_s: 60 };
const agent = { name: 'calendar-agent', role: 'observer', capabilities: [], lane: { node: 'forge', model: 'qwen-local', budget }, max_steps: 1, origin: { by: 'owner' } };
const context = { owner: true, prompt: 'make calendar bot' };

function service() {
  let nextId = 1;
  const created: Record<string, unknown>[] = [];
  const bots = {
    config: { defaultBudget: budget },
    async list() { return { bots: [] }; },
    async create(body: Record<string, unknown>) {
      const bot = { ...body, bot_id: String(nextId++).padStart(32, '0'), status: 'paused' };
      created.push(bot);
      return bot;
    },
    async resume(id: string) { return created.find(bot => bot.bot_id === id)!; },
  };
  const adk = { config: { defaultBudget: budget }, async agent() { return agent; } };
  const caps = { async resolve() { return undefined; }, async search() { return []; } };
  return { auto: new AutoAgents({ adk: adk as never, bots: bots as never, caps }), created };
}

describe('make_bot calendar summaries', () => {
  it('includes weekdays and distinguishes weekly schedules from monthly day 1', async () => {
    const first = service();
    const monday = await first.auto.makeBot({ agent: 'calendar-agent', schedule: { at: '09:00', tz: 'UTC', weekdays: [1] } }, context);
    const friday = await first.auto.makeBot({ agent: 'calendar-agent', name: 'friday', schedule: { at: '09:00', tz: 'UTC', weekdays: [5] } }, context);
    const monthly = await first.auto.makeBot({ agent: 'calendar-agent', name: 'monthly', schedule: { at: '09:00', tz: 'UTC', monthdays: [1] } }, context);
    expect(monday.summary).toContain('09:00 weekdays 1 UTC');
    expect(friday.summary).toContain('09:00 weekdays 5 UTC');
    expect(monday.summary).not.toBe(friday.summary);
    expect(monthly.summary).toContain('09:00 monthdays 1 UTC');
    expect(monthly.summary).not.toBe(monday.summary);
    expect(first.created.map(bot => bot.schedule)).toEqual([
      { at: '09:00', tz: 'UTC', weekdays: [1], missed: 'skip' },
      { at: '09:00', tz: 'UTC', weekdays: [5], missed: 'skip' },
      { at: '09:00', tz: 'UTC', monthdays: [1], missed: 'skip' },
    ]);
  });

  it('includes selected months while preserving the local time and timezone', async () => {
    const first = service();
    const allMonths = await first.auto.makeBot({ agent: 'calendar-agent', schedule: { at: '09:00', tz: 'America/Chicago', monthdays: [1] } }, context);
    const march = await first.auto.makeBot({ agent: 'calendar-agent', name: 'march', schedule: { at: '09:00', tz: 'America/Chicago', monthdays: [1], months: [3] } }, context);
    expect(allMonths.summary).toContain('09:00 monthdays 1 America/Chicago');
    expect(march.summary).toContain('09:00 monthdays 1 months 3 America/Chicago');
    expect(allMonths.summary).not.toBe(march.summary);
    expect(first.created[1].schedule).toEqual({ at: '09:00', tz: 'America/Chicago', monthdays: [1], months: [3], missed: 'skip' });
  });
});
