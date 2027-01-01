import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AutoAgents } from '../src/code/tools/autoagents.js';
import { AdkClient, DEFAULT_ADK } from '../src/prime/agents.js';
import { BotsClient, DEFAULT_BOTS } from '../src/prime/bots.js';

// Loopback stand-in for the echo-adk-api service. No real service or bot is called.
const BOT = 'b'.repeat(32);
const CAP = 'echo.knowledge.search';
const PAUSED_EVENT = 'prime_autoagent_bot_paused_for_approval';
const AGENT = {
  name: 'scout', role: 'observer', skills: [], capabilities: [CAP], max_steps: 12,
  lane: { node: 'forge', model: 'qwen-local', budget: {} }, instruction: 'Purpose: watch',
};
type Row = Record<string, unknown>;
type Answer = (res: ServerResponse) => void;
const servers: Server[] = [];
afterEach(async () => {
  while (servers.length) {
    const server = servers.pop()!;
    server.closeAllConnections();
    await new Promise<void>(r => server.close(() => r()));
  }
});
const json = (status: number, value: unknown): Answer => res => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
};
/** Sends the headers and the first part of a body, then closes the connection. */
const cut = (status: number): Answer => res => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.write(`{"bot_id":"${BOT}",`);
  setTimeout(() => res.destroy(), 20);
};

/** `read` is the status a later GET of the bot reports; undefined makes that read fail. */
async function make(options: { resume: Answer; read?: string; tier?: number }) {
  const seen: string[] = [], events: Row[] = [];
  let bot: Row | undefined;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const route = `${req.method} ${req.url}`;
      seen.push(route);
      if (route === 'GET /agents/scout') json(200, AGENT)(res);
      else if (route === 'GET /v2/bots') json(200, { bots: bot ? [bot] : [] })(res);
      else if (route === 'POST /v2/bots') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Row;
        bot = { ...body, bot_id: BOT, status: 'paused' };
        json(201, bot)(res);
      } else if (route === `POST /v2/bots/${BOT}/resume`) options.resume(res);
      else if (route === `GET /v2/bots/${BOT}` && options.read !== undefined)
        json(200, { ...bot, status: options.read })(res);
      else json(500, { error: 'unavailable', message: 'down' })(res);
    });
  });
  servers.push(server);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const auto = new AutoAgents({
    adk: new AdkClient({ ...DEFAULT_ADK, baseUrl }),
    bots: new BotsClient({ ...DEFAULT_BOTS, baseUrl }, { health: 500, mutate: 500, poll: 500 }),
    caps: { resolve: async id => ({ id, tier: options.tier ?? 0 }), search: async () => [] },
    events: event => events.push(event),
  });
  const built = await auto.makeBot({ agent: 'scout' }, { owner: true, prompt: 'Watch it' });
  const count = (route: string) => seen.filter(s => s === route).length;
  return {
    bot: built.bot!, summary: built.summary, names: events.map(e => e.event),
    creates: count('POST /v2/bots'), resumes: count(`POST /v2/bots/${BOT}/resume`),
    reads: count(`GET /v2/bots/${BOT}`),
  };
}

const uncertain: { name: string; resume: Answer }[] = [
  { name: 'the time limit is reached', resume: () => undefined },
  { name: 'the connection closes before an answer', resume: res => { res.destroy(); } },
  { name: 'the answer is cut off', resume: cut(200) },
  { name: 'an error answer is cut off', resume: cut(503) },
  { name: 'the answer is not JSON', resume: res => { res.end('not json'); } },
  {
    name: 'the service says the outcome is unknown',
    resume: json(504, { error: 'timeout', message: 'no reply', outcome_unknown: true }),
  },
];

describe.each(uncertain)('make_bot when $name', ({ resume }) => {
  it('reports unknown when the bot cannot be read again', async () => {
    const made = await make({ resume });
    expect(made.bot).toMatchObject({ botId: BOT, status: 'unknown', autoResumed: false });
    expect([made.summary, ...made.bot.approval.reasons].join('\n'))
      .not.toMatch(/stays paused|was refused/);
    expect(made.summary).toContain('may already be running');
    expect(made.names).not.toContain(PAUSED_EVENT);
    expect(made).toMatchObject({ creates: 1, resumes: 1, reads: 1 });
  });
  it('reports the running status that a fresh read shows', async () => {
    const made = await make({ resume, read: 'running' });
    expect(made.bot).toMatchObject({
      status: 'running', autoResumed: true, approval: { required: false, reasons: [] },
    });
    expect(made.summary).toContain('status running');
    expect(made.summary).not.toMatch(/stays paused|was refused/);
    expect(made.names).not.toContain(PAUSED_EVENT);
    expect(made).toMatchObject({ creates: 1, resumes: 1, reads: 1 });
  });
  it('asks for approval when a fresh read shows the bot is still paused', async () => {
    const made = await make({ resume, read: 'paused' });
    expect(made.bot).toMatchObject({
      status: 'paused', autoResumed: false, approval: { required: true },
    });
    expect(made.bot.approval.reasons).toEqual([expect.stringContaining('still paused')]);
    expect(made.names).toContain(PAUSED_EVENT);
    expect(made).toMatchObject({ creates: 1, resumes: 1, reads: 1 });
  });
});

describe('make_bot when the outcome is known', () => {
  it('keeps the bot paused with the reason when the service refuses the resume', async () => {
    const refusal = json(503, { error: 'unavailable', message: 'scheduler down' });
    const made = await make({ resume: refusal, read: 'running' });
    expect(made.bot).toMatchObject({
      status: 'paused', autoResumed: false, approval: { required: true },
    });
    expect(made.bot.approval.reasons[0]).toContain('HTTP 503');
    expect(made.summary).toContain('stays paused');
    expect(made.names).toContain(PAUSED_EVENT);
    expect(made).toMatchObject({ creates: 1, resumes: 1, reads: 0 });
  });
  it('reports the status from a successful resume', async () => {
    const made = await make({ resume: json(200, { bot_id: BOT, status: 'idle' }) });
    expect(made.bot).toMatchObject({
      status: 'idle', autoResumed: true, approval: { required: false, reasons: [] },
    });
    expect(made).toMatchObject({ creates: 1, resumes: 1, reads: 0 });
  });
  it('sends no resume when the approval gate holds the bot back', async () => {
    const made = await make({ resume: json(200, { bot_id: BOT, status: 'idle' }), tier: 2 });
    expect(made.bot).toMatchObject({
      status: 'paused', autoResumed: false, approval: { required: true },
    });
    expect(made.bot.approval.reasons[0]).toContain('tier 2');
    expect(made.names).toContain(PAUSED_EVENT);
    expect(made).toMatchObject({ creates: 1, resumes: 0, reads: 0 });
  });
});
