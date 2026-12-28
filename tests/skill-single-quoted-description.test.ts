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

/** The instructions hold doubled apostrophes, so every case also checks that they stay unchanged. */
async function expectDescription(lines: string[], expected: string, newline = '\n') {
  const root = mkdtempSync(join(tmpdir(), 'echo-skill-single-quoted-'));
  roots.push(root);
  const instructions = "Keep the user''s text and '''' here.";
  const text = ['---', ...lines, 'name: sample', '---', '', instructions, ''].join(newline);
  writeFileSync(join(root, 'skill.md'), text);
  const env = environment([root]);

  const listed = await skills.run({ action: 'list' }, env, signal);
  expect(listed.skills).toEqual([
    { name: 'sample', description: expected, path: join(root, 'skill.md') },
  ]);
  const loaded = await skills.run({ action: 'load', name: 'sample' }, env, signal);
  expect(loaded).toMatchObject({ name: 'sample', description: expected, instructions });
}

describe('apostrophes in single-quoted skill descriptions', () => {
  it.each([
    [["description: 'Style: keep the user''s tone.'"], "Style: keep the user's tone."],
    [["description: 'The user''s and the owner''s.'"], "The user's and the owner's."],
    [["description: '''Fast'' mode.'"], "'Fast' mode."],
    [["description: 'For all users'''"], "For all users'"],
    [["description: 'Two '''' marks.'"], "Two '' marks."],
    [["description: 'First user''s", "  second owner''s", "  all users'''"],
      "First user's second owner's all users'"],
  ])('returns each pair as one apostrophe for %j', async (lines, expected) => {
    await expectDescription(lines, expected);
  });

  it('handles Windows line endings', async () => {
    const lines = ["description: 'The user''s", "  own text.'"];
    await expectDescription(lines, "The user's own text.", '\r\n');
  });

  it.each([
    [['description: "The user\'\'s text."'], "The user''s text."],
    [['description: "The user\'\'s', '  own text."'], "The user''s own text."],
    [["description: The user''s text."], "The user''s text."],
    [["description: The user''s", "  own users''"], "The user''s own users''"],
  ])('keeps doubled apostrophes outside single quotes for %j', async (lines, expected) => {
    await expectDescription(lines, expected);
  });

  it.each(['|', '|-', '>', '>-'])('keeps doubled apostrophes in %s block text', async marker => {
    const lines = [`description: ${marker}`, "  'The user''s", "  own text.'"];
    await expectDescription(lines, "'The user''s own text.'");
  });

  it('keeps backslashes in double-quoted and single-quoted values', async () => {
    await expectDescription(['description: "Use \\"fast\\" mode."'], 'Use \\"fast\\" mode.');
    await expectDescription(["description: 'The user''s C:\\new\\dir.'"], "The user's C:\\new\\dir.");
  });
});
