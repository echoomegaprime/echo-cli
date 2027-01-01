import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Workspace, redact } from '../src/code/workspace.js';

// Synthetic values, put together here so that no complete token shape is in the source.
const prefix = 'github_' + 'pat_';
const first = 'A1'.repeat(11);
const second = 'b2'.repeat(29) + 'c';
const token = `${prefix}${first}_${second}`;
const classic = 'ghp_' + 'd'.repeat(36);

describe('redact fine-grained GitHub tokens', () => {
  it.each([
    ['a plain sentence', 'Use ', ' for the release.'],
    ['a variable', 'GITHUB_TOKEN=', '\nNEXT=1'],
    ['an https address', 'https://', '@github.com/owner/repo.git'],
    ['a JSON string after an escaped line break', '{"log":"first\\n', '\\nlast"}'],
  ])('replaces only the token in %s', (_name, before, after) => {
    const output = redact(before + token + after);
    expect(output).toBe(`${before}[REDACTED]${after}`);
    expect(redact(output)).toBe(output);
  });

  it('replaces every token in a text', () => {
    expect(redact(`${token} ${token}\n${token}`)).toBe('[REDACTED] [REDACTED]\n[REDACTED]');
  });

  it('still replaces classic tokens', () => {
    expect(redact(`GITHUB_TOKEN=${classic}`)).toBe('GITHUB_TOKEN=[REDACTED]');
  });

  it.each([
    `Fine-grained tokens begin with ${prefix} and are longer.`,
    `The helper ${prefix}prefix_for_the_release_job is ordinary text.`,
  ])('keeps ordinary text: %s', text => {
    expect(redact(text)).toBe(text);
  });
});

describe('Workspace with fine-grained GitHub tokens', () => {
  let root: string;
  let workspace: Workspace;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-redact-github-'));
    workspace = new Workspace(root);
    writeFileSync(join(root, 'settings.txt'), `first\nGITHUB_TOKEN=${token}\nlast\n`);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('reads the file with only the token replaced', () => {
    expect(workspace.read('settings.txt')).toBe('first\nGITHUB_TOKEN=[REDACTED]\nlast\n');
  });

  it('finds the line by its name without returning the token', () => {
    expect(workspace.search('GITHUB_TOKEN')).toEqual([
      { path: 'settings.txt', line: 2, text: 'GITHUB_TOKEN=[REDACTED]' },
    ]);
    expect(workspace.search(second)).toEqual([]);
  });

  it('refuses an edit when the new or the existing content has a token', () => {
    expect(() => workspace.propose('new.txt', `GITHUB_TOKEN=${token}\n`)).toThrow(Error);
    expect(() => workspace.propose('settings.txt', 'first\nlast\n')).toThrow(Error);
  });

  it('accepts an edit that only names the prefix', () => {
    const content = `Fine-grained tokens begin with ${prefix} and are longer.\n`;
    expect(workspace.propose('notes.txt', content).after).toBe(content);
  });
});
