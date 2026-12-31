import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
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

function install(content: string, folder = 'sample') {
  const root = mkdtempSync(join(tmpdir(), 'echo-skill-frontmatter-'));
  roots.push(root);
  const directory = join(root, folder);
  mkdirSync(directory);
  const path = join(directory, 'skill.md');
  writeFileSync(path, content);
  return { root, path };
}

describe('skill frontmatter opening and closing whitespace', () => {
  it.each([
    ['---\n', '\n---\n'],
    ['--- \n', '\n--- \t\n'],
    ['---\t\r\n', '\r\n---  \r\n'],
  ])('lists and loads headers with delimiter whitespace', async (opening, closing) => {
    const fixture = install(`${opening}name: sample${closing}Instructions with no header lines.`);
    const env = environment([fixture.root]);

    await expect(skills.run({ action: 'list' }, env, signal)).resolves.toMatchObject({
      skills: [{ name: 'sample', description: '', path: fixture.path }],
    });
    await expect(skills.run({ action: 'load', name: 'sample' }, env, signal)).resolves.toMatchObject({
      name: 'sample', description: '', instructions: 'Instructions with no header lines.',
    });
  });

  it('keeps a non-delimiter opening line as an unparsed skill file', async () => {
    const fixture = install('---not a delimiter\nname: hidden\n---\nFull file instructions.', 'folder-name');
    const env = environment([fixture.root]);

    await expect(skills.run({ action: 'list' }, env, signal)).resolves.toMatchObject({
      skills: [{ name: 'folder-name', description: '', path: fixture.path }],
    });
    await expect(skills.run({ action: 'load', name: 'folder-name' }, env, signal)).resolves.toMatchObject({
      name: 'folder-name', description: '', instructions: '---not a delimiter\nname: hidden\n---\nFull file instructions.',
    });
  });
});
