import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/code/workspace.js';

const blockedNames = ['.git-credentials', '.netrc', '.npmrc', '.pgpass', 'id_ecdsa', 'id_dsa'];
const temporaryRoots: string[] = [];

function makeWorkspace(): { root: string; workspace: Workspace } {
  const root = mkdtempSync(join(tmpdir(), 'echo-workspace-'));
  temporaryRoots.push(root);
  mkdirSync(join(root, 'sub'), { recursive: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  return { root, workspace: new Workspace(root) };
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('Workspace credential filenames', () => {
  it('refuses credential files and matching private-key prefixes in every operation', () => {
    const { root, workspace } = makeWorkspace();
    for (const name of [...blockedNames, 'id_ecdsa_github', 'id_dsa_backup']) {
      writeFileSync(join(root, name), 'sensitive-marker');
      writeFileSync(join(root, 'sub', name), 'sensitive-marker');
      expect(() => workspace.read(name)).toThrow();
      expect(() => workspace.read(`sub/${name}`)).toThrow();
      expect(() => workspace.propose(name, 'replacement text')).toThrow();
      expect(() => workspace.propose(`sub/${name}`, 'replacement text')).toThrow();
    }
    expect(() => workspace.read('.NPMRC')).toThrow();
    expect(() => workspace.propose('sub/.PGPASS', 'replacement text')).toThrow();
  });

  it('omits credential files from root and subfolder listings', () => {
    const { root, workspace } = makeWorkspace();
    for (const name of blockedNames) {
      writeFileSync(join(root, name), 'sensitive-marker');
      writeFileSync(join(root, 'sub', name), 'sensitive-marker');
    }
    writeFileSync(join(root, 'ordinary.txt'), 'ordinary text');
    writeFileSync(join(root, 'sub', 'ordinary.txt'), 'ordinary text');

    expect(workspace.list()).toEqual(['ordinary.txt', 'src', 'sub']);
    expect(workspace.list('sub')).toEqual(['ordinary.txt']);
  });

  it('searches ordinary lookalikes but never credential files', () => {
    const { root, workspace } = makeWorkspace();
    for (const name of blockedNames) {
      writeFileSync(join(root, name), 'sensitive-marker');
      writeFileSync(join(root, 'sub', name), 'sensitive-marker');
    }
    writeFileSync(join(root, 'npmrc-notes.md'), 'sensitive-marker');
    writeFileSync(join(root, 'src', 'id_card.ts'), 'sensitive-marker');
    writeFileSync(join(root, 'src', 'grid_dsa.ts'), 'sensitive-marker');

    expect(workspace.search('sensitive-marker')).toEqual([
      { path: 'npmrc-notes.md', line: 1, text: 'sensitive-marker' },
      { path: 'src/grid_dsa.ts', line: 1, text: 'sensitive-marker' },
      { path: 'src/id_card.ts', line: 1, text: 'sensitive-marker' },
    ]);
  });

  it('keeps already protected files refused and ordinary lookalikes unchanged', () => {
    const { root, workspace } = makeWorkspace();
    for (const name of ['.env', 'id_rsa', 'id_ed25519']) writeFileSync(join(root, name), 'sensitive-marker');
    writeFileSync(join(root, 'npmrc-notes.md'), 'ordinary text');
    writeFileSync(join(root, 'src', 'id_card.ts'), 'ordinary source text');
    writeFileSync(join(root, 'src', 'grid_dsa.ts'), 'ordinary grid text');

    for (const name of ['.env', 'id_rsa', 'id_ed25519']) expect(() => workspace.read(name)).toThrow();
    expect(workspace.read('npmrc-notes.md')).toBe('ordinary text');
    expect(workspace.read('src/id_card.ts')).toBe('ordinary source text');
    expect(workspace.read('src/grid_dsa.ts')).toBe('ordinary grid text');
    expect(workspace.list('src')).toEqual(['grid_dsa.ts', 'id_card.ts']);
  });
});
