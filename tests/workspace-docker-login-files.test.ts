import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/code/workspace.js';

const MARKER = 'plain-marker';
const loginFiles = ['.docker/config.json', '.dockercfg'];
const otherCase = ['.DOCKER/Config.json', '.DockerCfg'];
const lookalikes = [
  '.dockerignore', 'Dockerfile', 'app/config.json', 'docker/config.json', 'docker-compose.yml',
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

describe('Workspace login files of Docker', () => {
  it.each(inBothFolders(loginFiles))('refuses to read or edit %s', file => {
    const workspace = makeWorkspace(loginFiles);
    expect(() => workspace.read(file)).toThrow('Protected path');
    expect(() => workspace.propose(file, 'ordinary text')).toThrow('Protected path');
  });

  it.each(inBothFolders(otherCase))('refuses %s without regard to letter case', file => {
    const workspace = makeWorkspace(otherCase);
    expect(() => workspace.read(file)).toThrow('Protected path');
    expect(() => workspace.propose(file, 'ordinary text')).toThrow('Protected path');
  });

  it('refuses to list the .docker folder', () => {
    const workspace = makeWorkspace(loginFiles);
    expect(() => workspace.list('.docker')).toThrow('Protected path');
    expect(() => workspace.list('sub/.docker')).toThrow('Protected path');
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

  it.each(['.npmrc', '.kube/config'])('still refuses %s', file => {
    const workspace = makeWorkspace([file]);
    expect(() => workspace.read(file)).toThrow('Protected path');
    expect(() => workspace.propose(file, 'ordinary text')).toThrow('Protected path');
    expect(workspace.search(MARKER)).toEqual([]);
  });

  it('keeps ordinary Docker and configuration files available', () => {
    const workspace = makeWorkspace(lookalikes);
    const names = ['.dockerignore', 'Dockerfile', 'app', 'docker', 'docker-compose.yml'];
    expect(workspace.list()).toEqual([...names, 'sub']);
    expect(workspace.list('docker')).toEqual(['config.json']);
    expect(workspace.search(MARKER).map(hit => hit.path)).toEqual(inBothFolders(lookalikes));
    for (const file of inBothFolders(lookalikes)) {
      expect(workspace.read(file)).toBe(MARKER);
      expect(workspace.propose(file, 'ordinary text')).toMatchObject({
        path: file, after: 'ordinary text',
      });
    }
  });
});
