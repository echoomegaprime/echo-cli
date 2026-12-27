import { describe, expect, it, vi } from 'vitest';
import { echoMemory } from '../src/code/tools/echo-memory.js';
import { DEFAULT_TOOLS } from '../src/code/tools/config.js';
import { TOOL_MODULES, ToolKit, type SdkInvoke } from '../src/code/tools/index.js';

const signal = () => new AbortController().signal;
const key = () => [
  '-----BEGIN ',
  'RSA PRIVATE KEY-----\n',
  'Z'.repeat(80),
  '\n-----END ',
  'RSA PRIVATE KEY-----',
].join('');
const token = () => ['g', 'hp_', 'A'.repeat(24)].join('');
const environment = (sdk: SdkInvoke, crystal = false) => ({ sdk, crystal, skillRoots: [], mcpAllow: [], now: () => 0 });

describe('echo_memory redaction', () => {
  it('redacts a private key and token before the memory cap is applied', async () => {
    const sdk = vi.fn<SdkInvoke>().mockResolvedValue({ data: [{ id: 'memory-1', kind: 'fact', content: `${'ordinary '.repeat(130)}${key()} ${token()}` }] });
    const result = await echoMemory.run({ query: 'secrets' }, environment(sdk), signal());
    const content = String((result.memories as Array<{ content: string }>)[0].content);
    expect(content).toContain('ordinary ordinary');
    expect(content).not.toContain('Z'.repeat(80));
    expect(content).not.toContain(token());
  });

  it('redacts Crystal summaries before their shorter cap is applied', async () => {
    const sdk = vi.fn<SdkInvoke>().mockImplementation(async capability => capability === 'echo.context.recall'
      ? { data: [] } : { hits: [{ id: 'crystal-1', kind: 'fact', summary: `${'ordinary '.repeat(85)}${key()}` }] });
    const result = await echoMemory.run({ query: 'secrets' }, environment(sdk, true), signal());
    const summary = String((result.crystal as Array<{ summary: string }>)[0].summary);
    expect(summary).toContain('ordinary ordinary');
    expect(summary).not.toContain('Z'.repeat(80));
  });

  it('keeps short ordinary memories unchanged and still clips long ordinary memories', async () => {
    const short = 'A short ordinary memory';
    const long = 'x'.repeat(2400);
    const sdk = vi.fn<SdkInvoke>().mockResolvedValue({ data: [{ id: 'short', content: short }, { id: 'long', content: long }] });
    const result = await echoMemory.run({ query: 'ordinary', limit: 2 }, environment(sdk), signal());
    const memories = result.memories as Array<{ content: string }>;
    expect(memories[0].content).toBe(short);
    expect(memories[1].content).toContain('x'.repeat(1000));
    expect(memories[1].content.length).toBeLessThan(long.length);
  });

  it('redacts a token that crosses the memory cap', async () => {
    const sdk = vi.fn<SdkInvoke>().mockResolvedValue({ data: [{ id: 'memory-1', content: `${'ordinary '.repeat(133)}${token()}` }] });
    const result = await echoMemory.run({ query: 'token' }, environment(sdk), signal());
    expect(String((result.memories as Array<{ content: string }>)[0].content)).not.toContain(token());
  });

  it('keeps redaction out of the recorded runtime event as well as the result', async () => {
    const sdk = vi.fn<SdkInvoke>().mockResolvedValue({ data: [{ id: 'memory-1', content: `${'ordinary '.repeat(85)}${key()}` }] });
    const tools = new ToolKit(DEFAULT_TOOLS, { sdk, now: () => 0 }, TOOL_MODULES).forTurn({ audience: 'owner' });
    const outcome = await tools!.execute({ action: 'tool', tool: 'echo_memory', args: { query: 'secrets' } });
    expect(JSON.stringify(outcome.result)).not.toContain('Z'.repeat(80));
    expect(JSON.stringify(tools!.events)).not.toContain('Z'.repeat(80));
  });
});
