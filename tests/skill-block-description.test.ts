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

function install(frontmatter: string, newline = '\n') {
  const root = mkdtempSync(join(tmpdir(), 'echo-skill-description-'));
  roots.push(root);
  const body = `${frontmatter}${newline}---${newline}${newline}# Instructions${newline}Keep this text unchanged.${newline}`;
  writeFileSync(join(root, 'skill.md'), body);
  return { root, body };
}

describe('skill block descriptions', () => {
  it.each(['|', '|-', '|+', '>', '>+'])('removes the %s block marker from listed and loaded descriptions', async marker => {
    const fixture = install([
      '---',
      'name: sample',
      `description: ${marker}`,
      '  First line of the description.',
      '  Second line of the description.',
      'category: example',
    ].join('\n'));
    const env = environment([fixture.root]);

    const listed = await skills.run({ action: 'list' }, env, signal);
    expect(listed.skills).toEqual([{ name: 'sample', description: 'First line of the description. Second line of the description.', path: join(fixture.root, 'skill.md') }]);

    const loaded = await skills.run({ action: 'load', name: 'sample' }, env, signal);
    expect(loaded).toMatchObject({
      name: 'sample',
      description: 'First line of the description. Second line of the description.',
      instructions: '# Instructions\nKeep this text unchanged.',
    });
  });

  it('handles Windows line endings and keeps later fields separate', async () => {
    const fixture = install([
      '---',
      'name: windows-skill',
      'description: |+',
      '  Windows first line.',
      '  Windows second line.',
      'version: separate-field',
    ].join('\r\n'), '\r\n');
    const result = await skills.run({ action: 'load', name: 'windows-skill' }, environment([fixture.root]), signal);

    expect(result.description).toBe('Windows first line. Windows second line.');
    expect(result.instructions).toBe('# Instructions\r\nKeep this text unchanged.');
  });

  it.each([
    ['description: plain one-line', 'plain one-line'],
    ['description: "quoted one-line"', 'quoted one-line'],
    ['description: | text after the bar', '| text after the bar'],
  ])('preserves existing description behavior for %s', async (line, expected) => {
    const fixture = install(['---', 'name: sample', line, '---'].join('\n'));
    const result = await skills.run({ action: 'list' }, environment([fixture.root]), signal);
    expect(result.skills[0]).toMatchObject({ name: 'sample', description: expected });
  });

  it.each(['>', '>-'])('preserves existing folded-marker behavior for %s', async marker => {
    const fixture = install(['---', 'name: sample', `description: ${marker}`, '  Folded description.', '---'].join('\n'));
    const result = await skills.run({ action: 'list' }, environment([fixture.root]), signal);
    expect(result.skills[0]).toMatchObject({ name: 'sample', description: 'Folded description.' });
  });
});
