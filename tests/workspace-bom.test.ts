import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hash, Workspace } from '../src/code/workspace.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(bytes: Uint8Array): { root: string; workspace: Workspace } {
  const root = mkdtempSync(join(tmpdir(), 'echo-workspace-bom-'));
  roots.push(root);
  writeFileSync(join(root, 'file.txt'), bytes);
  return { root, workspace: new Workspace(root) };
}

describe('Workspace BOM preservation', () => {
  it.each([
    ['without a BOM', new TextEncoder().encode('original Ω\n')],
    ['with a UTF-8 BOM', Uint8Array.from([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('original Ω\n')])]
  ])('restores the original bytes after apply and revert %s', (_label, original) => {
    const { root, workspace } = fixture(original);
    const proposal = workspace.propose('file.txt', 'replacement\n');

    expect(hash(workspace.read('file.txt'))).toBe(proposal.beforeHash);
    workspace.apply(proposal);
    expect(readFileSync(join(root, 'file.txt'))).toEqual(Buffer.from('replacement\n'));
    workspace.apply(proposal, true);
    expect(readFileSync(join(root, 'file.txt'))).toEqual(Buffer.from(original));
  });

  it('refuses binary and invalid UTF-8 files', () => {
    const binary = fixture(Uint8Array.from([0x61, 0x00, 0x62]));
    expect(() => binary.workspace.read('file.txt')).toThrow('Binary file refused');

    const invalidUtf8 = fixture(Uint8Array.from([0xff, 0xfe]));
    expect(() => invalidUtf8.workspace.read('file.txt')).toThrow();
  });
});
