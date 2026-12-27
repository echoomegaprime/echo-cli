import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function setupWorkspace() {
  const root = mkdtempSync(join(tmpdir(), 'echo-workspace-search-'));
  roots.push(root);
  return { root, workspace: new Workspace(root) };
}

describe('workspace search in large folders', () => {
  it('searches beyond the directory listing limit and descends into the last entry', () => {
    const { root, workspace } = setupWorkspace();
    for (let i = 1; i <= 199; i++) writeFileSync(join(root, `file-${String(i).padStart(3, '0')}.txt`), i === 181 ? 'needle in a late file\n' : 'ordinary text\n');
    mkdirSync(join(root, 'zzz-subfolder'));
    writeFileSync(join(root, 'zzz-subfolder', 'nested.txt'), 'needle in a late subfolder\n');

    expect(workspace.list()).toHaveLength(150);
    expect(workspace.search('needle')).toEqual([
      { path: 'file-181.txt', line: 1, text: 'needle in a late file' },
      { path: 'zzz-subfolder/nested.txt', line: 1, text: 'needle in a late subfolder' },
    ]);
  });

  it('visits at most 500 entries while preserving protected-name filtering and hit limits', () => {
    const { root, workspace } = setupWorkspace();
    for (let i = 1; i <= 520; i++) writeFileSync(join(root, `file-${String(i).padStart(3, '0')}.txt`), i === 491 || i === 511 ? 'boundary needle\n' : 'ordinary text\n');
    writeFileSync(join(root, '.env'), 'boundary needle\n');

    expect(workspace.search('boundary needle')).toEqual([{ path: 'file-491.txt', line: 1, text: 'boundary needle' }]);
  });

  it('returns no more than 40 matches', () => {
    const { root, workspace } = setupWorkspace();
    for (let i = 1; i <= 50; i++) writeFileSync(join(root, `match-${String(i).padStart(3, '0')}.txt`), 'repeated match\n');

    expect(workspace.search('repeated match')).toHaveLength(40);
  });
});
