import { describe, expect, it } from 'vitest';
import { ToolKit, mcpPlugins, parseToolsConfig } from '../src/code/tools/index.js';
import type { McpGateway } from '../src/code/tools/index.js';
import { argsKey } from '../src/code/tools/util.js';

function fixture() {
  const calls: Array<{ id: string; tool: string; args: Record<string, unknown> }> = [];
  const gateway: McpGateway = {
    async list() {
      return [{ id: 'notes', name: 'Notes', tools: [{ name: 'add', description: 'Add a note' }] }];
    },
    async call(id, tool, args) {
      calls.push({ id, tool, args });
      return { received: args };
    },
  };
  const config = parseToolsConfig({ mcp: { allow: ['notes:add'] }, budget: { calls: 8 } });
  const kit = new ToolKit(config, { mcp: gateway, now: () => 1000 }, [mcpPlugins]);
  return { calls, kit };
}

const firstArguments = { text: 'Report', nested: { body: 'line one\n  line two', list: ['A', 'B'] } };
const changedArguments = { text: 'report', nested: { body: 'line one\n line two', list: ['a', 'b'] } };
const reorderedArguments = { nested: { list: ['A', 'B'], body: 'line one\n  line two' }, text: 'Report' };

describe('mcp_plugins exact argument deduplication', () => {
  it('keeps case and whitespace changes live, but deduplicates exact arguments regardless of key order', async () => {
    const { calls, kit } = fixture();
    const turn = kit.forTurn({ audience: 'owner' })!;
    const call = (argumentsValue: Record<string, unknown>) => turn.execute({
      action: 'tool', tool: 'mcp_plugins', args: { action: 'call', connection: 'notes', tool: 'add', arguments: argumentsValue },
    });

    const first = await call(firstArguments);
    const changed = await call(changedArguments);
    const repeat = await call(reorderedArguments);

    expect(calls).toEqual([
      { id: 'notes', tool: 'add', args: firstArguments },
      { id: 'notes', tool: 'add', args: changedArguments },
    ]);
    expect((first.result as { result: { received: unknown } }).result.received).toEqual(firstArguments);
    expect((changed.result as { result: { received: unknown } }).result.received).toEqual(changedArguments);
    expect((changed.result as { deduplicated?: boolean }).deduplicated).not.toBe(true);
    expect((repeat.result as { deduplicated?: boolean }).deduplicated).toBe(true);
    expect(turn.used).toBe(2);
    expect(argsKey('mcp_plugins', { arguments: firstArguments, action: 'call' })).toBe(argsKey('mcp_plugins', { action: 'call', arguments: reorderedArguments }));
    expect(argsKey('mcp_plugins', { arguments: firstArguments })).not.toBe(argsKey('mcp_plugins', { arguments: changedArguments }));
  });

  it('does not cache mcp_plugins results across turns', async () => {
    const { calls, kit } = fixture();
    const action = { action: 'tool' as const, tool: 'mcp_plugins', args: { action: 'call', connection: 'notes', tool: 'add', arguments: firstArguments } };
    await kit.forTurn({ audience: 'owner' })!.execute(action);
    await kit.forTurn({ audience: 'owner' })!.execute(action);
    expect(calls).toHaveLength(2);
  });
});
