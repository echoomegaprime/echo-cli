import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { skills } from '../src/code/tools/skills.js';
import { ToolRefused } from '../src/code/tools/types.js';
import type { ToolEnvironment } from '../src/code/tools/types.js';

const roots: string[] = [];
const signal = new AbortController().signal;
const sources = 'Plain list of sources.\n';

afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function temporary() {
  const root = mkdtempSync(join(tmpdir(), 'echo-skill-references-'));
  roots.push(root);
  return root;
}

function install(root: string, name: string) {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\n---\nBody of ${name}.\n`);
  return dir;
}

/** Skill `plain` has a regular file named `references`, `folder` a real folder, `bare` neither. */
function fixture() {
  const root = temporary();
  writeFileSync(join(install(root, 'plain'), 'references'), sources);
  const references = join(install(root, 'folder'), 'references');
  mkdirSync(references);
  writeFileSync(join(references, 'zeta.md'), 'Zeta text.\n');
  writeFileSync(join(references, 'alpha.md'), 'Alpha text.\n');
  install(root, 'bare');
  const env: ToolEnvironment = {
    skillRoots: [root], mcpAllow: [], crystal: false, now: () => 0,
  };
  return { root, run: (args: Record<string, unknown>) => skills.run(args, env, signal) };
}

describe('skill references entry', () => {
  it('loads a skill whose references entry is a regular file', async () => {
    expect(await fixture().run({ action: 'load', name: 'plain' })).toMatchObject({
      ok: true, name: 'plain', instructions: 'Body of plain.', references: [],
    });
  });

  it.each(['references', 'guide.md'])('refuses %s when references is a file', async file => {
    const refused = fixture().run({ action: 'reference', name: 'plain', file });
    await expect(refused).rejects.toBeInstanceOf(ToolRefused);
  });

  it('lists every skill beside the one with a regular file', async () => {
    const listed = await fixture().run({ action: 'list' });
    expect(listed.skills).toMatchObject([{ name: 'bare' }, { name: 'folder' }, { name: 'plain' }]);
  });

  it('lists a real references folder in sorted order and reads a listed file', async () => {
    const { run } = fixture();
    expect(await run({ action: 'load', name: 'folder' })).toMatchObject({
      ok: true, references: ['alpha.md', 'zeta.md'],
    });
    expect(await run({ action: 'reference', name: 'folder', file: 'zeta.md' })).toMatchObject({
      ok: true, file: 'zeta.md', content: 'Zeta text.\n',
    });
  });

  it('loads a skill without a references entry', async () => {
    expect(await fixture().run({ action: 'load', name: 'bare' })).toMatchObject({
      ok: true, instructions: 'Body of bare.', references: [],
    });
  });

  it('does not follow a symbolic link named references', async () => {
    const { root, run } = fixture(), target = temporary();
    writeFileSync(join(target, 'outside.md'), 'Outside text.\n');
    symlinkSync(target, join(root, 'bare', 'references'), 'junction');

    expect(await run({ action: 'load', name: 'bare' })).toMatchObject({ ok: true, references: [] });
    await expect(run({ action: 'reference', name: 'bare', file: 'outside.md' }))
      .rejects.toBeInstanceOf(ToolRefused);
  });
});
