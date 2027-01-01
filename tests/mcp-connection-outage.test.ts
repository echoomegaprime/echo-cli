import { describe, expect, it, vi } from 'vitest';
import { ToolKit, parseToolsConfig } from '../src/code/tools/index.js';
import { mcpPlugins } from '../src/code/tools/mcp-plugins.js';
import { ToolRefused, type ToolEnvironment } from '../src/code/tools/types.js';
import type { McpConnection } from '../src/prime/hub.js';
import { connectionGateway } from '../src/prime/tools-bridge.js';

function healthy(...names: string[]) {
  return {
    listTools: vi.fn<McpConnection['listTools']>(
      async () => names.map(name => ({ name, inputSchema: { type: 'object' } })),
    ),
    call: vi.fn<McpConnection['call']>(async () => ({ state: 'ready' })),
  };
}
function broken() {
  const connection = healthy('read');
  connection.listTools.mockRejectedValue(new Error('pipe closed'));
  return connection;
}
function environment(
  named: Record<string, McpConnection>, mcpAllow: string[],
): ToolEnvironment {
  return {
    mcp: connectionGateway(named), mcpAllow, skillRoots: [], crystal: false, now: () => 1000,
  };
}
const run = (env: ToolEnvironment, action: string, connection?: string, tool?: string) =>
  mcpPlugins.run({ action, connection, tool }, env, new AbortController().signal);
const failure = (pending: Promise<unknown>) =>
  pending.then(() => undefined, (error: unknown) => error);

describe('mcp_plugins while a connection is down', () => {
  it.each(['down:read', 'down:*'])('names the connection allowed by %s', async entry => {
    const env = environment({ down: broken(), up: healthy('find', 'drop') }, [entry, 'up:find']);
    const result = await run(env, 'list');
    expect(result.unavailable).toEqual(['down']);
    expect(result.connections).toEqual([
      { id: 'up', name: 'up', tools: [{ name: 'find', description: null }] },
    ]);
  });

  it('does not name a connection without an allow-list entry', async () => {
    const env = environment({ down: broken(), up: healthy('find') }, ['up:find', 'down2:read']);
    const result = await run(env, 'list');
    expect(result.unavailable ?? []).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('down');
  });

  it.each([
    ['schema', 'down:read'], ['schema', 'down:*'], ['call', 'down:read'], ['call', 'down:*'],
  ])('fails %s for %s with the real cause, not a refusal', async (action, entry) => {
    const down = broken();
    const error = await failure(run(environment({ down }, [entry]), action, 'down', 'read'));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ToolRefused);
    expect((error as Error).message).toContain('pipe closed');
    expect(down.call).not.toHaveBeenCalled();
  });

  it.each(['schema', 'call'])('still refuses %s for a tool that is not allowed', async action => {
    const down = broken(), env = environment({ down }, ['down:read']);
    await expect(run(env, action, 'down', 'write')).rejects.toBeInstanceOf(ToolRefused);
    expect(down.call).not.toHaveBeenCalled();
  });

  it('still calls a tool on a healthy connection', async () => {
    const env = environment({ down: broken(), up: healthy('find') }, ['down:*', 'up:find']);
    expect(await run(env, 'call', 'up', 'find')).toMatchObject({
      ok: true, result: { state: 'ready' },
    });
  });

  it('shows the tools again once the connection works', async () => {
    const down = healthy('read'), env = environment({ down }, ['down:read']);
    down.listTools.mockRejectedValueOnce(new Error('pipe closed'));
    expect((await run(env, 'list')).unavailable).toEqual(['down']);
    const result = await run(env, 'list');
    expect(result.unavailable ?? []).toEqual([]);
    expect(result.connections).toMatchObject([{ id: 'down', tools: [{ name: 'read' }] }]);
  });

  it('is recorded by the tool runtime as failed, not refused', async () => {
    const config = parseToolsConfig({ mcp: { allow: ['down:read'] } });
    const mcp = connectionGateway({ down: broken() });
    const turn = new ToolKit(config, { mcp }, [mcpPlugins]).forTurn({ audience: 'owner' })!;
    const args = { action: 'call', connection: 'down', tool: 'read' };
    await turn.execute({ action: 'tool', tool: 'mcp_plugins', args });
    expect(turn.events.at(-1)?.evidence).toEqual({ status: 'failed' });
  });
});

describe('mcp_plugins without an outage', () => {
  it.each([[[]], [['other']]])('refuses a tool missing from %j', async names => {
    const up = healthy(...names), env = environment({ up }, ['up:find']);
    expect((await run(env, 'list')).unavailable ?? []).toEqual([]);
    await expect(run(env, 'schema', 'up', 'find')).rejects.toBeInstanceOf(ToolRefused);
    await expect(run(env, 'call', 'up', 'find')).rejects.toBeInstanceOf(ToolRefused);
    expect(up.call).not.toHaveBeenCalled();
  });

  it('still rejects with AbortError when the listing is cancelled', async () => {
    const up = healthy('find'), controller = new AbortController();
    up.listTools.mockImplementation(async () => {
      controller.abort();
      throw new Error('pipe closed');
    });
    const env = environment({ up }, ['up:find']);
    await expect(mcpPlugins.run({ action: 'list' }, env, controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
  });
});
