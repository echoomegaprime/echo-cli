import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/code/workspace.js';

const MARKER = 'plain-marker';
const loginFiles = ['.envrc', '.envrc.local', '.pypirc', '.kube/config', '.kube/cache/notes.txt'];
const lookalikes = [
  '.dockerignore', '.envoy.yaml', 'environment.ts', 'kube/config', 'pypirc-notes.md',
];
const temporaryRoots: string[] = [];

/** Every file is written in the workspace root and in the subfolder sub. */
function makeWorkspace(files: string[]): Workspace {
  const root = mkdtempSync(join(tmpdir(), 'echo-workspace-'));
  temporaryRoots.push(root);
  for (const file of inBothFolders(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), MARKER);
  }
  return new Workspace(root);
}

function inBothFolders(files: string[]): string[] {
  return [...files, ...files.map(file => `sub/${file}`)];
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('Workspace login files of direnv, PyPI and Kubernetes', () => {
  it.each(inBothFolders(loginFiles))('refuses to read or edit %s', file => {
    const workspace = makeWorkspace(loginFiles);
    expect(() => workspace.read(file)).toThrow();
    expect(() => workspace.propose(file, 'ordinary text')).toThrow();
  });

  it.each(inBothFolders(['.ENVRC', '.EnvRc.Local', '.PyPiRc', '.KUBE/config']))(
    'refuses %s without regard to letter case', file => {
      const workspace = makeWorkspace(['.ENVRC', '.EnvRc.Local', '.PyPiRc', '.KUBE/config']);
      expect(() => workspace.read(file)).toThrow();
      expect(() => workspace.propose(file, 'ordinary text')).toThrow();
    });

  it('refuses to list the .kube folder', () => {
    const workspace = makeWorkspace(loginFiles);
    expect(() => workspace.list('.kube')).toThrow();
    expect(() => workspace.list('sub/.kube')).toThrow();
  });

  it('leaves the login files out of listings and search results', () => {
    const workspace = makeWorkspace([...loginFiles, 'ordinary.txt']);
    expect(workspace.list()).toEqual(['ordinary.txt', 'sub']);
    expect(workspace.list('sub')).toEqual(['ordinary.txt']);
    expect(workspace.search(MARKER)).toEqual([
      { path: 'ordinary.txt', line: 1, text: MARKER },
      { path: 'sub/ordinary.txt', line: 1, text: MARKER },
    ]);
  });

  it.each(['.env', '.env.local', '.netrc', '.npmrc'])('still refuses %s', file => {
    const workspace = makeWorkspace([file]);
    expect(() => workspace.read(file)).toThrow();
    expect(() => workspace.propose(file, 'ordinary text')).toThrow();
    expect(workspace.list()).toEqual(['sub']);
    expect(workspace.search(MARKER)).toEqual([]);
  });

  it('keeps ordinary files with similar names available', () => {
    const workspace = makeWorkspace(lookalikes);
    const names = ['.dockerignore', '.envoy.yaml', 'environment.ts', 'kube', 'pypirc-notes.md'];
    expect(workspace.list()).toEqual([...names, 'sub']);
    expect(workspace.list('sub')).toEqual(names);
    expect(workspace.list('kube')).toEqual(['config']);
    expect(workspace.search(MARKER).map(hit => hit.path)).toEqual(inBothFolders(lookalikes));
    for (const file of inBothFolders(lookalikes)) {
      expect(workspace.read(file)).toBe(MARKER);
      expect(workspace.propose(file, 'ordinary text')).toMatchObject({
        path: file, after: 'ordinary text',
      });
    }
  });
});
