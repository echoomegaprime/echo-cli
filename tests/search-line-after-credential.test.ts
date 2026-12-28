import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/code/workspace.js';

const hidden = 'q'.repeat(12);
const roots: string[] = [];

function workspaceWith(content: string): Workspace {
  const root = mkdtempSync(join(tmpdir(), 'echo-search-credential-'));
  roots.push(root);
  writeFileSync(join(root, 'sample.txt'), content);
  return new Workspace(root);
}

function hitLines(workspace: Workspace, query: string): number[] {
  return workspace.search(query).map(hit => hit.line);
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe.each([['LF', '\n'], ['CRLF', '\r\n']])('search lines after a credential, %s', (_name, eol) => {
  it.each([
    ['a name without quotes', ['apiKey =', `  "${hidden}"`, 'target'], 2, 3],
    ['a quoted name', ['"password":', `  "${hidden}"`, 'target'], 2, 3],
    ['an empty line before the value', ['apiKey =', '', `  "${hidden}"`, 'target'], 3, 4],
    ['a value on two lines', ['"password":', `  "${hidden} \\`, 'tail"', 'target'], 2, 4],
    ['an escaped value on two lines',
      ['apiKey =', `  \\"${hidden}\\`, 'tail\\"', 'target'], 2, 4],
  ])('reports the original lines for %s', (_case, content, valueLine, targetLine) => {
    const workspace = workspaceWith(content.join(eol));
    expect(hitLines(workspace, 'target')).toEqual([targetLine]);
    expect(hitLines(workspace, 'REDACTED')).toEqual([valueLine]);
    expect(workspace.search(hidden)).toEqual([]);
  });

  it('reports the original lines around several credentials and a key block', () => {
    const workspace = workspaceWith([
      'target above',
      'apiKey =',
      `  "${hidden}"`,
      'target between',
      '"password":',
      `  "${hidden} \\`,
      'tail",',
      'target between',
      `"secret": "${hidden} \\`,
      'tail",',
      `password = "${hidden}"`,
      'target below',
      '-----BEGIN FAKE PRIVATE KEY-----',
      hidden,
      '-----END FAKE PRIVATE KEY-----',
      'target last',
    ].join(eol));

    expect(workspace.read('sample.txt')).toBe([
      'target above',
      'apiKey =',
      '  "[REDACTED]"',
      'target between',
      '"password":',
      '  "[REDACTED]",',
      'target between',
      '"secret": "[REDACTED]",',
      'password = "[REDACTED]"',
      'target below',
      '[REDACTED PRIVATE KEY]',
      'target last',
    ].join(eol));
    expect(hitLines(workspace, 'target')).toEqual([1, 4, 8, 12, 16]);
    expect(hitLines(workspace, 'REDACTED')).toEqual([3, 6, 9, 11, 13]);
    expect(workspace.search(hidden)).toEqual([]);
  });
});
