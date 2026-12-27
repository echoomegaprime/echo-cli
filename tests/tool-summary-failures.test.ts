import { describe, expect, it } from 'vitest';
import { ToolCache, TurnTools } from '../src/code/tools/runtime.js';
import { ToolRefused, type ToolAction, type ToolModule } from '../src/code/tools/types.js';

const probe = (run: ToolModule['run']): ToolModule => ({
  spec: {
    name: 'probe', family: 'web', description: 'Fixture tool', cacheTtlMs: 1000,
    params: { query: { type: 'string', description: 'Query' } },
  },
  available: () => ({ available: true }), run,
});
const turn = (run: ToolModule['run'], cache = new ToolCache(() => 0), calls = 5) => new TurnTools(
  [probe(run)], { skillRoots: [], mcpAllow: [], crystal: false, now: () => 0 }, cache,
  { calls, wallMs: 1000, resultChars: 500 },
);
const action = (query = 'x'): ToolAction => ({ action: 'tool', tool: 'probe', args: { query } });
const statuses = (tools: TurnTools) =>
  tools.events.filter(e => e.type === 'tool_result').map(e => e.evidence?.status);

describe('failed calls in the end of turn tool summary', () => {
  it('counts an ok false answer and its repeat as failed without changing the statuses', async () => {
    const tools = turn(async () => ({ ok: false, error: 'Nothing found' }));
    await tools.execute(action());
    expect(tools.summary()).toContain('Tools used: probe ×1 (1 failed).');
    await tools.execute(action());
    expect(tools.summary()).toBe('Turn ended after 1 tool calls without a final answer from the model. '
      + 'Tools used: probe ×2 (2 failed). Ask again with a narrower question to continue.');
    expect(statuses(tools)).toEqual(['returned', 'deduplicated']);
  });

  it.each([
    { error: new Error('Fixture outage'), status: 'failed' },
    { error: new ToolRefused('Fixture refusal'), status: 'refused' },
  ])('counts the repeat of a call that threw as failed ($status)', async ({ error, status }) => {
    const tools = turn(async () => { throw error; });
    await tools.execute(action()); await tools.execute(action());
    expect(tools.summary()).toContain('Tools used: probe ×2 (2 failed).');
    expect(statuses(tools)).toEqual([status, 'deduplicated']);
  });

  it('counts an ok false answer as failed when compaction drops the ok field', async () => {
    const fields = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`field${i}`, i]));
    const tools = turn(async () => ({ ...fields, ok: false }));
    await tools.execute(action());
    expect(tools.events[1].result).not.toHaveProperty('ok');
    expect(tools.summary()).toContain('Tools used: probe ×1 (1 failed).');
  });

  it.each([{ ok: true }, { answer: '42' }])('shows no failed count for %j', async result => {
    const cache = new ToolCache(() => 0), first = turn(async () => result, cache);
    await first.execute(action()); await first.execute(action());
    expect(first.summary()).toContain('Tools used: probe ×2.');
    expect(statuses(first)).toEqual(['returned', 'deduplicated']);
    const second = turn(async () => result, cache);
    await second.execute(action()); await second.execute(action());
    expect(second.summary()).toContain('Tools used: probe ×2.');
    expect(statuses(second)).toEqual(['cached', 'deduplicated']);
  });

  it('counts only the failed calls of a mixed turn, including a budget refusal', async () => {
    const tools = turn(async args => ({ ok: args.query === 'good' }), undefined, 2);
    for (const query of ['good', 'bad', 'good', 'bad', 'late']) await tools.execute(action(query));
    expect(tools.summary()).toContain('Tools used: probe ×5 (3 failed).');
    expect(statuses(tools))
      .toEqual(['returned', 'returned', 'deduplicated', 'deduplicated', 'budget']);
  });
});
