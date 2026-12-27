import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync,
  symlinkSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'echo-workspace-dangling-'));
  roots.push(root);
  const project = join(root, 'project');
  mkdirSync(project);
  return { project, destination: join(root, 'destination'), workspace: new Workspace(project) };
}

/** Creates the link and returns a check that it is unchanged and its destination still missing. */
function danglingLink(destination: string, link: string): () => void {
  // Windows allows junctions without extra rights; other systems ignore the type.
  symlinkSync(destination, link, 'junction');
  const original = readlinkSync(link);
  return () => {
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link)).toBe(original);
    expect(existsSync(destination)).toBe(false);
  };
}

describe('Workspace links with a missing destination', () => {
  it('refuses to propose or hash the link and leaves it alone', () => {
    const { project, destination, workspace } = fixture();
    const expectUntouched = danglingLink(destination, join(project, 'output'));

    expect(() => workspace.propose('output', 'new\n')).toThrow('Linked paths');
    expect(() => workspace.currentHash('output')).toThrow('Linked paths');
    expectUntouched();
  });

  it('refuses to apply a new file when the link appeared after the proposal', () => {
    const { project, destination, workspace } = fixture();
    const proposal = workspace.propose('output', 'new\n');
    const expectUntouched = danglingLink(destination, join(project, 'output'));

    expect(() => workspace.apply(proposal)).toThrow('Linked paths');
    expectUntouched();
    expect(readdirSync(project)).toEqual(['output']);
  });

  it('refuses a path below a folder link', () => {
    const { project, destination, workspace } = fixture();
    const expectUntouched = danglingLink(destination, join(project, 'build'));

    expect(() => workspace.propose('build/output.txt', 'new\n')).toThrow('Linked paths');
    expectUntouched();
  });

  it('leaves the link out of the list and keeps ordinary entries', () => {
    const { project, destination, workspace } = fixture();
    writeFileSync(join(project, 'a.txt'), 'text\n');
    mkdirSync(join(project, 'folder'));
    const expectUntouched = danglingLink(destination, join(project, 'output'));

    expect(workspace.list()).toEqual(['a.txt', 'folder']);
    expectUntouched();
  });
});

describe('Workspace paths around the link check', () => {
  it('still refuses a link whose destination exists', () => {
    const { project, destination, workspace } = fixture();
    mkdirSync(destination);
    symlinkSync(destination, join(project, 'linked'), 'junction');

    expect(() => workspace.propose('linked', 'new\n')).toThrow('Linked paths');
    expect(() => workspace.propose('linked/file.txt', 'new\n')).toThrow('Linked paths');
    expect(() => workspace.currentHash('linked')).toThrow('Linked paths');
    expect(workspace.list()).toEqual([]);
    expect(readdirSync(destination)).toEqual([]);
  });

  it('still creates a new file and removes it on revert', () => {
    const { project, workspace } = fixture();
    expect(workspace.currentHash('new.txt')).toBeNull();
    const proposal = workspace.propose('new.txt', 'new\n');
    expect(proposal.before).toBeNull();

    workspace.apply(proposal);
    expect(readFileSync(join(project, 'new.txt'), 'utf8')).toBe('new\n');
    workspace.apply(proposal, true);
    expect(readdirSync(project)).toEqual([]);
  });

  it('still edits an ordinary file and restores it on revert', () => {
    const { project, workspace } = fixture();
    const file = join(project, 'file.txt');
    writeFileSync(file, 'old\n');
    const proposal = workspace.propose('file.txt', 'new\n');
    expect(proposal.before).toBe('old\n');

    workspace.apply(proposal);
    expect(readFileSync(file, 'utf8')).toBe('new\n');
    workspace.apply(proposal, true);
    expect(readFileSync(file, 'utf8')).toBe('old\n');
    expect(readdirSync(project)).toEqual(['file.txt']);
  });

  it('still reports no content below a missing folder or a file', () => {
    const { project, workspace } = fixture();
    writeFileSync(join(project, 'file.txt'), 'text\n');

    expect(workspace.currentHash('missing/child.txt')).toBeNull();
    expect(workspace.currentHash('file.txt/child.txt')).toBeNull();
  });
});
