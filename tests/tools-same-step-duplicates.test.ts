import { describe, expect, it } from 'vitest';
import { ToolKit, mcpPlugins, parseToolsConfig } from '../src/code/tools/index.js';
import type { McpGateway, ToolArgs, ToolModule } from '../src/code/tools/index.js';

interface StepEntry { tool: string; status: string; result: Record<string, unknown> }
const entries = (result: unknown) => (result as { results: StepEntry[] }).results;

function fixture(budgetCalls = 8) {
  const runs: ToolArgs[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const lookup: ToolModule = {
    spec: {
      name: 'lookup_fixture', family: 'knowledge', description: 'Controlled lookup', cacheTtlMs: 0,
      params: {
        query: { type: 'string', required: true, description: 'Query' },
        limit: { type: 'integer', description: 'Count' },
        options: { type: 'object', description: 'Options' },
      },
    },
    available: () => ({ available: true }),
    async run(args) {
      runs.push(args);
      // The slow call can only finish after the fast one of the same step has run.
      if (args.query === 'slow') await gate;
      if (args.query === 'fast') release();
      return { ok: true, query: args.query };
    },
  };
  const fetchPage: ToolModule = {
    spec: {
      name: 'web_fetch', family: 'web', description: 'Controlled page read', cacheTtlMs: 0,
      params: { url: { type: 'string', required: true, description: 'Address' } },
    },
    available: () => ({ available: true }),
    async run(args) { runs.push(args); return { ok: true, url: args.url }; },
  };
  const config = parseToolsConfig({ budget: { calls: budgetCalls } });
  const kit = new ToolKit(config, { now: () => 1000 }, [lookup, fetchPage]);
  return { runs, turn: kit.forTurn({ audience: 'owner' })! };
}

const duplicates: Array<{ name: string; first: ToolArgs; second: ToolArgs }> = [
  {
    name: 'the order of argument names',
    first: { query: 'echo', limit: 2 },
    second: { limit: 2, query: 'echo' },
  },
  {
    name: 'the order of nested argument names',
    first: { query: 'echo', options: { a: 1, deep: { b: 2, c: 3 } } },
    second: { options: { deep: { c: 3, b: 2 }, a: 1 }, query: 'echo' },
  },
  {
    name: 'letter case and extra spaces',
    first: { query: 'Echo CLI' },
    second: { query: '  echo   cli ' },
  },
  {
    name: 'an optional argument given as null',
    first: { query: 'echo' },
    second: { query: 'echo', limit: null },
  },
];

describe('duplicate calls inside one parallel step', () => {
  it.each(duplicates)('runs once when calls differ only in $name', async ({ first, second }) => {
    const { runs, turn } = fixture(1);
    const step = await turn.execute({ action: 'tools', calls: [
      { tool: 'lookup_fixture', args: first },
      { tool: 'lookup_fixture', args: second },
    ] });

    expect(runs).toHaveLength(1);
    expect(turn.used).toBe(1);
    expect(turn.budgetExhausted).toBe(false);
    expect(entries(step.result)).toEqual([
      { tool: 'lookup_fixture', status: 'returned', result: { ok: true, query: first.query } },
    ]);

    const later = await turn.execute({ action: 'tool', tool: 'lookup_fixture', args: second });
    expect(later.result).toMatchObject({ ok: true, deduplicated: true });
    expect(runs).toHaveLength(1);
    expect(turn.used).toBe(1);
    expect(turn.budgetExhausted).toBe(false);
  });

  it('does the outside action of a reordered plugin call once', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const gateway: McpGateway = {
      async list() {
        return [{ id: 'notes', name: 'Notes', tools: [{ name: 'add', description: 'Add a note' }] }];
      },
      async call(_id, _tool, args) { sent.push(args); return { saved: true }; },
    };
    const config = parseToolsConfig({ mcp: { allow: ['notes:add'] } });
    const kit = new ToolKit(config, { mcp: gateway, now: () => 1000 }, [mcpPlugins]);
    const turn = kit.forTurn({ audience: 'owner' })!;
    const call = (args: Record<string, unknown>) => ({
      tool: 'mcp_plugins',
      args: { action: 'call', connection: 'notes', tool: 'add', arguments: args },
    });
    await turn.execute({ action: 'tools', calls: [
      call({ title: 'Report', body: 'Text' }),
      call({ body: 'Text', title: 'Report' }),
    ] });

    expect(sent).toEqual([{ title: 'Report', body: 'Text' }]);
    expect(turn.used).toBe(1);
  });

  it('runs different calls separately and keeps their results in call order', async () => {
    const { runs, turn } = fixture();
    const step = await turn.execute({ action: 'tools', calls: [
      { tool: 'lookup_fixture', args: { query: 'slow' } },
      { tool: 'lookup_fixture', args: { query: 'fast' } },
      { tool: 'lookup_fixture', args: { query: 'fast', limit: 3 } },
    ] });

    expect(runs).toHaveLength(3);
    expect(turn.used).toBe(3);
    expect(entries(step.result).map(e => e.result.query)).toEqual(['slow', 'fast', 'fast']);
  });

  it('runs both web_fetch addresses that differ only in letter case', async () => {
    const { runs, turn } = fixture();
    const urls = ['https://example.com/AbC', 'https://example.com/aBc'];
    const step = await turn.execute({
      action: 'tools', calls: urls.map(url => ({ tool: 'web_fetch', args: { url } })),
    });

    expect(runs).toEqual(urls.map(url => ({ url })));
    expect(turn.used).toBe(2);
    expect(entries(step.result).map(e => e.result.url)).toEqual(urls);
  });

  it('still refuses an invalid call next to a valid one', async () => {
    const { runs, turn } = fixture();
    const step = await turn.execute({ action: 'tools', calls: [
      { tool: 'lookup_fixture', args: { query: 'echo' } },
      { tool: 'lookup_fixture', args: { query: 'echo', unknown: 1 } },
    ] });

    expect(entries(step.result).map(e => e.status)).toEqual(['returned', 'refused']);
    expect(runs).toHaveLength(1);
    expect(turn.used).toBe(1);
  });
});
