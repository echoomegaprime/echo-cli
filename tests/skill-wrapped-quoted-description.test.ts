import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { skills } from '../src/code/tools/index.js';
import type { ToolEnvironment } from '../src/code/tools/index.js';

const roots: string[] = [];
const signal = new AbortController().signal;
const environment = (skillRoots: string[]): ToolEnvironment => ({
  skillRoots, mcpAllow: [], crystal: false, now: () => 0,
});

afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

/** The name follows the description, so every case also checks that the next field stays separate. */
async function expectDescription(lines: string[], expected: string, newline = '\n') {
  const root = mkdtempSync(join(tmpdir(), 'echo-skill-quoted-'));
  roots.push(root);
  const text = ['---', ...lines, 'name: sample', '---', '', 'Instructions.', ''].join(newline);
  writeFileSync(join(root, 'skill.md'), text);
  const env = environment([root]);

  const listed = await skills.run({ action: 'list' }, env, signal);
  expect(listed.skills).toEqual([
    { name: 'sample', description: expected, path: join(root, 'skill.md') },
  ]);
  const loaded = await skills.run({ action: 'load', name: 'sample' }, env, signal);
  expect(loaded).toMatchObject({
    name: 'sample', description: expected, instructions: 'Instructions.',
  });
}

describe('wrapped quoted skill descriptions', () => {
  it.each(['"', "'"])('removes surrounding %s marks from wrapped text', async quote => {
    const two = [`description: ${quote}First line`, `  second line.${quote}`];
    await expectDescription(two, 'First line second line.');
  });

  it.each(['"', "'"])('removes surrounding %s marks over three lines', async quote => {
    const three = [`description: ${quote}First line`, '  second line', `    third line.${quote}`];
    await expectDescription(three, 'First line second line third line.');
  });

  it('handles Windows line endings', async () => {
    const lines = ['description: "First line', '  second line."'];
    await expectDescription(lines, 'First line second line.', '\r\n');
  });

  it.each([
    [['description: "Use the \'fast\'', "  or 'slow' mode.\""], "Use the 'fast' or 'slow' mode."],
    [["description: 'Use the \"fast\"", '  or "slow" mode.\''], 'Use the "fast" or "slow" mode.'],
  ])('keeps inner marks of the other kind in %j', async (lines, expected) => {
    await expectDescription(lines, expected);
  });

  it('strips only the outer marks when the first line ends with an escaped mark', async () => {
    const lines = ['description: "Use \\"fast\\"', '  mode."'];
    await expectDescription(lines, 'Use \\"fast\\" mode.');
  });

  it.each([
    [['description: "One line."'], 'One line.'],
    [["description: 'One line.'"], 'One line.'],
    [['description: Use "fast" or "slow"'], 'Use "fast" or "slow"'],
    [['description: Use "fast"', '  or "slow"'], 'Use "fast" or "slow"'],
    [['description: Plain first', '  and second.'], 'Plain first and second.'],
  ])('keeps existing behavior for %j', async (lines, expected) => {
    await expectDescription(lines, expected);
  });

  it.each(['|', '|-', '>', '>-'])('keeps quote marks around %s block text', async marker => {
    const lines = [`description: ${marker}`, '  "First line', '  second line."'];
    await expectDescription(lines, '"First line second line."');
    await expectDescription([`description: ${marker}`, "  'Only line.'"], "'Only line.'");
  });
});
