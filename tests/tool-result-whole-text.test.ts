import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { TOOL_MODULES, ToolKit, parseToolsConfig } from '../src/code/tools/index.js';
import type { ToolAction, ToolModule } from '../src/code/tools/index.js';
import type { ChatTool, ToolContext } from '../src/code/tools/autoagents.js';
import { OwnerBotTools } from '../src/prime/bot-tools.js';

interface TextResult { ok: boolean; text: string }
interface StepEntry { tool: string; status: string; result: TextResult }

const words = (length: number) => 'Check every step twice. '.repeat(1000).slice(0, length);
/** The longest text whose complete result still fits the budget. */
const longest = (budget: number) => budget - JSON.stringify({ ok: true, text: '' }).length;

const longText: ToolModule = {
  spec: {
    name: 'long_text', family: 'web', description: 'Text of a given length', cacheTtlMs: 0,
    params: { length: { type: 'integer', required: true, max: 20000, description: 'Length' } },
  },
  available: () => ({ available: true }),
  run: async args => ({ ok: true, text: words(args.length as number) }),
};
const call = (length: number) => ({ tool: 'long_text', args: { length } });
const single = (length: number): ToolAction => ({ action: 'tool', ...call(length) });

function turn(resultChars = 6000) {
  const config = parseToolsConfig({ budget: { resultChars } });
  return new ToolKit(config, { now: () => 1000 }, [longText]).forTurn({ audience: 'owner' })!;
}

const context: ToolContext = {
  owner: true, prompt: 'Read a text', sessionId: 'text-session', requestId: 'text-request',
};
function owner(definitions: ChatTool[] = []) {
  const budget = { calls: 8, wallMs: 60000, resultChars: 6000 };
  return new OwnerBotTools({ tools: () => definitions }, context, turn(), budget);
}
const botTool = (name: string, run: ChatTool['run'], readOnly: boolean): ChatTool =>
  ({ name, description: name, inputSchema: { type: 'object' }, ownerOnly: true, readOnly, run });

function expectShortened(result: unknown, budget: number) {
  const { text } = result as TextResult;
  expect(JSON.stringify(result).length).toBeLessThanOrEqual(budget);
  expect(text.startsWith(words(80))).toBe(true);
  expect(text).toContain('[truncated');
}

describe('long texts in tool results', () => {
  it.each([
    { name: 'TurnTools', tools: () => turn() },
    { name: 'OwnerBotTools', tools: () => owner() },
  ])('are whole up to the budget and shortened above it through $name', async ({ tools }) => {
    const fits = longest(6000);
    for (const length of [3900, fits]) {
      expect((await tools().execute(single(length))).result)
        .toEqual({ ok: true, text: words(length) });
    }
    for (const length of [fits + 1, 20000]) {
      expectShortened((await tools().execute(single(length))).result, 6000);
    }
  });

  it('are whole in a loaded skill', async () => {
    const root = mkdtempSync(join(tmpdir(), 'whole-skill-'));
    try {
      const instructions = `${words(3880)}\nFinal step: report.`;
      mkdirSync(join(root, 'alpha'));
      writeFileSync(join(root, 'alpha', 'SKILL.md'),
        `---\nname: alpha\ndescription: Alpha procedure\n---\n${instructions}\n`);
      const config = parseToolsConfig({ skills: { roots: [root] } });
      const kit = new ToolKit(config, { now: () => 1000 }, TOOL_MODULES);
      const outcome = await kit.forTurn({ audience: 'owner' })!
        .execute({ action: 'tool', tool: 'skills', args: { action: 'load', name: 'alpha' } });
      expect(outcome.result).toMatchObject({ ok: true, name: 'alpha', instructions });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('are whole in a parallel step when they fit the share of their call', async () => {
    const fits = longest(2000);
    const step = await turn().execute({
      action: 'tools', calls: [call(1500), call(fits), call(fits + 1)],
    });
    const { results } = step.result as { results: StepEntry[] };
    expect(results.map(entry => entry.status)).toEqual(['returned', 'returned', 'returned']);
    expect(results[0].result.text).toBe(words(1500));
    expect(results[1].result.text).toBe(words(fits));
    expectShortened(results[2].result, 2000);
  });

  it('have a share of at least 500 characters in a parallel step', async () => {
    const fits = longest(500);
    const step = await turn(500).execute({ action: 'tools', calls: [call(400), call(fits)] });
    const { results } = step.result as { results: StepEntry[] };
    expect(results.map(entry => entry.result.text)).toEqual([words(400), words(fits)]);
  });

  it('stay shortened in owner bot results, so a partly shown note is not edited', async () => {
    const edit = vi.fn(async () => ({ ok: true })), bot_id = 'a'.repeat(32);
    const tools = owner([
      botTool('bot_memory_read', async () => ({ data: { text: words(4200) } }), true),
      botTool('bot_memory_edit', edit, false),
    ]);
    const read = await tools.execute({ action: 'tool', tool: 'bot_memory_read', args: { bot_id } });
    expectShortened((read.result as { data: TextResult }).data, 6000);
    const refused = await tools.execute({
      action: 'tool', tool: 'bot_memory_edit', args: { bot_id, text: 'new', expected_revision: 1 },
    });
    expect(refused.result).toMatchObject({ ok: false });
    expect(edit).not.toHaveBeenCalled();
  });
});
