import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoAgents, type ToolContext } from '../src/code/tools/autoagents.js';
import { AdkClient, DEFAULT_ADK } from '../src/prime/agents.js';
import { BotsClient, DEFAULT_BOTS } from '../src/prime/bots.js';

// In-memory stand-in for the echo-adk-api service. No real service or bot is called.
type Row = Record<string, unknown>;
let agents: Row[], bots: Row[], creates: Row[], auto: AutoAgents;

function answer(method: string, path: string, body: Row): [number, unknown] {
  const [, id, resume] = /^\/v2\/bots\/([0-9a-f]{32})(\/resume)?$/.exec(path) ?? [];
  const agent = agents.find(a => path === `/agents/${String(a.name)}`);
  const bot = bots.find(b => b.bot_id === id);
  if (method === 'GET' && path === '/agents') return [200, { agents }];
  if (method === 'POST' && path === '/agents') {
    if (agents.some(a => a.name === body.name)) return [409, { error: 'invalid' }];
    agents.push(body);
    return [201, body];
  }
  if (method === 'GET' && agent) return [200, agent];
  if (method === 'GET' && path === '/v2/bots') return [200, { bots }];
  if (method === 'POST' && path === '/v2/bots') {
    creates.push(body);
    const made = { ...body, bot_id: String(creates.length).repeat(32), status: 'paused' };
    bots.push(made);
    return [201, made];
  }
  if (method === 'GET' && bot && !resume) return [200, bot];
  if (method === 'POST' && bot && resume) {
    bot.status = 'idle';
    return [200, bot];
  }
  return [404, { error: 'not_found' }];
}

beforeEach(() => {
  agents = []; bots = []; creates = [];
  vi.stubGlobal('fetch', async (url: URL, init?: { method?: string; body?: string }) => {
    const body = init?.body ? JSON.parse(init.body) as Row : {};
    const [status, value] = answer(init?.method ?? 'GET', url.pathname, body);
    return new Response(JSON.stringify(value), { status });
  });
  auto = new AutoAgents({
    adk: new AdkClient(DEFAULT_ADK), bots: new BotsClient(DEFAULT_BOTS),
    caps: { resolve: async () => undefined, search: async () => [] },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const agentArgs = (name: string, extra: Row = {}) => (
  { name, role: 'observer', purpose: 'Watch the queue', capabilities: [], ...extra }
);
const calendar = { at: '09:00', tz: 'America/Chicago', weekdays: [1, 3], missed: 'once' };
const contexts: { name: string; ctx: ToolContext }[] = [
  {
    name: 'a session and a request id',
    ctx: { owner: true, prompt: 'Watch it', sessionId: 'session-1', requestId: 'request-1' },
  },
  { name: 'only a prompt', ctx: { owner: true, prompt: 'Watch it' } },
];

describe.each(contexts)('make_bot naming an agent made with a task_key, with $name', ({ ctx }) => {
  it.each([
    { given: 60, kept: { every_s: 3600 } },
    { given: calendar, kept: calendar },
  ])('keeps the make_agent schedule $kept', async ({ given, kept }) => {
    await auto.makeAgent(agentArgs('scout', { schedule: given, task_key: 'watch' }), ctx);
    const made = await auto.makeBot({ agent: 'scout' }, ctx);
    expect(creates.map(c => c.schedule)).toEqual([kept]);
    expect(made.bot).toMatchObject({ agent: 'scout', schedule: kept, existing: false });
  });

  it.each([[['first', 'second']], [['second', 'first']]])(
    'gives each agent its own schedule when bots are made in the order %j', async order => {
      await auto.makeAgent(agentArgs('first', { schedule: 60, task_key: 'one' }), ctx);
      await auto.makeAgent(agentArgs('second', { schedule: calendar, task_key: 'two' }), ctx);
      const kept: Row = { first: { every_s: 3600 }, second: calendar };
      for (const agent of order) {
        const made = await auto.makeBot({ agent }, ctx);
        expect(made.bot).toMatchObject({ agent, schedule: kept[agent], existing: false });
      }
      expect(creates.map(c => c.schedule)).toEqual(order.map(agent => kept[agent]));
      for (const agent of order)
        expect((await auto.makeBot({ agent }, ctx)).bot).toMatchObject({ agent, existing: true });
      expect(creates).toHaveLength(2);
    });

  it('does not lend a schedule to an agent made without one', async () => {
    await auto.makeAgent(agentArgs('timed', { schedule: 60, task_key: 'one' }), ctx);
    await auto.makeAgent(agentArgs('untimed', { task_key: 'two' }), ctx);
    expect((await auto.makeBot({ agent: 'untimed' }, ctx)).bot!.schedule).toBeNull();
    expect((await auto.makeBot({ agent: 'timed' }, ctx)).bot!.schedule).toEqual({ every_s: 3600 });
    expect(creates.map(c => c.schedule)).toEqual([null, { every_s: 3600 }]);
  });

  it.each([
    { given: 15, used: { every_s: 900 } },
    { given: null, used: null },
  ])('lets an explicit make_bot schedule of $given win', async ({ given, used }) => {
    await auto.makeAgent(agentArgs('scout', { schedule: 60, task_key: 'watch' }), ctx);
    const made = await auto.makeBot({ agent: 'scout', schedule: given }, ctx);
    expect(creates.map(c => c.schedule)).toEqual([used]);
    expect(made.bot!.schedule).toEqual(used);
  });

  it('does not hand the schedule to another request', async () => {
    await auto.makeAgent(agentArgs('scout', { schedule: 60, task_key: 'watch' }), ctx);
    const other = { owner: true, prompt: 'Other', sessionId: 'session-2', requestId: 'request-2' };
    expect((await auto.makeBot({ agent: 'scout' }, other)).bot!.schedule).toBeNull();
    expect(creates.map(c => c.schedule)).toEqual([null]);
  });

  it('returns the existing bot when make_bot is repeated, with or without the agent', async () => {
    await auto.makeAgent(agentArgs('scout', { schedule: 60, task_key: 'watch' }), ctx);
    const { botId } = (await auto.makeBot({ agent: 'scout' }, ctx)).bot!;
    for (const args of [{ agent: 'scout' }, {}])
      expect((await auto.makeBot(args, ctx)).bot).toMatchObject({ botId, existing: true });
    expect(creates).toHaveLength(1);
  });

  it('still keeps the schedule when both tools share the key or neither has one', async () => {
    await auto.makeAgent(agentArgs('scout', { schedule: 60, task_key: 'watch' }), ctx);
    await auto.makeBot({ agent: 'scout', task_key: 'watch' }, ctx);
    const unkeyed = { ...ctx, prompt: 'Another prompt' };
    if (ctx.requestId) unkeyed.requestId = 'request-3';
    await auto.makeAgent(agentArgs('plain', { schedule: calendar }), unkeyed);
    await auto.makeBot({ agent: 'plain' }, unkeyed);
    expect(creates.map(c => c.schedule)).toEqual([{ every_s: 3600 }, calendar]);
  });
});
