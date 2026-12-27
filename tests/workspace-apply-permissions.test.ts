import {
  chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(): { root: string; file: string; workspace: Workspace } {
  const root = mkdtempSync(join(tmpdir(), 'echo-workspace-permissions-'));
  roots.push(root);
  return { root, file: join(root, 'file.txt'), workspace: new Workspace(root) };
}

function withUmask(mask: number, run: () => void): void {
  const previous = process.umask(mask);
  try { run(); } finally { process.umask(previous); }
}

const permissions = (path: string) => statSync(path).mode & 0o777;

describe('Workspace permission preservation', () => {
  const modes = [0o666, 0o777, 0o755, 0o640, 0o600];
  const cases = [0o022, 0o077].flatMap(mask => modes.map(mode => ({
    mask, mode, label: `mode ${mode.toString(8)} with umask ${mask.toString(8)}`
  })));

  it.each(cases)('keeps $label after apply and revert', ({ mask, mode }) => {
    const { root, file, workspace } = fixture();
    writeFileSync(file, 'original\n');
    chmodSync(file, mode);
    // Read back from disk because Windows keeps only the write bit.
    const before = permissions(file);
    const proposal = workspace.propose('file.txt', 'replacement Ω\n');

    withUmask(mask, () => workspace.apply(proposal));
    expect(readFileSync(file, 'utf8')).toBe('replacement Ω\n');
    expect(permissions(file)).toBe(before);
    expect(readdirSync(root)).toEqual(['file.txt']);

    withUmask(mask, () => workspace.apply(proposal, true));
    expect(readFileSync(file, 'utf8')).toBe('original\n');
    expect(permissions(file)).toBe(before);
    expect(readdirSync(root)).toEqual(['file.txt']);
  });

  it('creates a new file for the owner only and removes it on revert', () => {
    const { root, file, workspace } = fixture();
    const proposal = workspace.propose('file.txt', 'created\n');

    withUmask(0o022, () => workspace.apply(proposal));
    expect(readFileSync(file, 'utf8')).toBe('created\n');
    expect(permissions(file)).toBe(process.platform === 'win32' ? 0o666 : 0o600);
    expect(readdirSync(root)).toEqual(['file.txt']);

    withUmask(0o022, () => workspace.apply(proposal, true));
    expect(readdirSync(root)).toEqual([]);
  });

  it('leaves text and permissions alone when the file changed since the proposal', () => {
    const { root, file, workspace } = fixture();
    writeFileSync(file, 'original\n');
    chmodSync(file, 0o666);
    const before = permissions(file);
    const proposal = workspace.propose('file.txt', 'replacement\n');
    writeFileSync(file, 'changed elsewhere\n');

    withUmask(0o077, () => {
      expect(() => workspace.apply(proposal)).toThrow('File changed since review');
    });
    expect(readFileSync(file, 'utf8')).toBe('changed elsewhere\n');
    expect(permissions(file)).toBe(before);
    expect(readdirSync(root)).toEqual(['file.txt']);
  });
});
