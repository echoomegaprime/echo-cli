import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/code/workspace.js';

const hidden = 'q'.repeat(12);
const roots: string[] = [];

function workspaceWith(content: string): Workspace {
  const root = mkdtempSync(join(tmpdir(), 'echo-search-quoted-'));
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

describe.each([['LF', '\n'], ['CRLF', '\r\n']])('search of quoted values, %s', (_name, eol) => {
  it.each([
    ['three double quotes', [`"""${hidden} tail"""`], '"""[REDACTED]"""'],
    ['three single quotes', [`'''${hidden} tail'''`], "'''[REDACTED]'''"],
    ['three quotes on several lines', ['"""', hidden, 'tail"""'], '"""[REDACTED]"""'],
    ['a space in front', [`" ${hidden} tail"`], '"[REDACTED]"'],
    ['a second line', [`"${hidden} one`, `  ${hidden} tail"`], '"[REDACTED]"'],
    ['an escaped line break', [`"${hidden} \\`, '  tail"'], '"[REDACTED]"'],
  ])('hides a whole value with %s', (_case, value, safe) => {
    const workspace = workspaceWith(
      ['target', `password = ${value.join(eol)}`, 'target', 'last'].join(eol));
    const readLine = workspace.read('sample.txt').split('\n')[1];

    expect(readLine.trimEnd()).toBe(`password = ${safe}`);
    expect(workspace.searchResult(hidden)).toEqual({ hits: [], incomplete: false });
    expect(workspace.search('tail')).toEqual([]);
    expect(workspace.search('password')).toEqual([
      { path: 'sample.txt', line: 2, text: readLine },
    ]);
    expect(hitLines(workspace, 'target')).toEqual([1, 2 + value.length]);
  });

  it('reports the original lines around several values and key blocks', () => {
    const workspace = workspaceWith([
      'target',
      'password = """',
      hidden,
      'tail"""',
      'target',
      'apiKey =',
      `  "${hidden}"`,
      'target',
      '-----BEGIN FAKE PRIVATE KEY-----',
      hidden,
      '-----END FAKE PRIVATE KEY-----',
      'target',
      `secret: "${hidden}`,
      '  tail"',
      'target',
      '"password": "\\',
      '-----BEGIN FAKE PRIVATE KEY-----\\',
      `${hidden}\\`,
      '-----END FAKE PRIVATE KEY-----"',
      'target',
    ].join(eol));

    expect(hitLines(workspace, 'target')).toEqual([1, 5, 8, 12, 15, 20]);
    expect(hitLines(workspace, 'REDACTED')).toEqual([2, 7, 9, 13, 16]);
    expect(workspace.search(hidden)).toEqual([]);
    expect(workspace.search('tail')).toEqual([]);
  });

  it.each(['ask("Password: ")', 'label = "Password: "'])('finds the lines after %s', label => {
    const workspace = workspaceWith([label, 'target', 'print("ok")', 'target'].join(eol));

    expect(hitLines(workspace, 'target')).toEqual([2, 4]);
    expect(hitLines(workspace, 'print("ok")')).toEqual([3]);
  });
});
