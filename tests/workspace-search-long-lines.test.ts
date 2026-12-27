import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function workspaceWith(content: string) {
  const root = mkdtempSync(join(tmpdir(), 'echo-workspace-search-'));
  roots.push(root);
  writeFileSync(join(root, 'sample.txt'), content);
  return new Workspace(root);
}

describe('Workspace.search excerpts of long lines', () => {
  const filler = 'ordinary '.repeat(100);

  it.each([
    ['at the end of the line', filler + 'needle', 'needle'],
    ['in the middle of the line', filler + 'needle ' + filler, 'needle'],
    ['across column 400', 'a'.repeat(397) + 'needle' + 'b'.repeat(600), 'needle'],
    ['one character past column 400', 'a'.repeat(395) + 'needle', 'needle'],
    ['with the longest query', filler + 'n'.repeat(200) + filler, 'n'.repeat(200)],
    ['with an odd query length', filler + 'n'.repeat(199) + filler, 'n'.repeat(199)],
  ])('contains a match %s', (_name, line, query) => {
    const hits = workspaceWith(['first', line, 'last'].join('\n')).search(query);

    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ path: 'sample.txt', line: 2 });
    expect(hits[0].text).toContain(query);
    expect(hits[0].text).toHaveLength(400);
    expect(line).toContain(hits[0].text);
  });

  it('shows text on both sides of a match in the middle of a long line', () => {
    const [hit] = workspaceWith(filler + 'needle ' + filler).search('needle');

    expect(hit.text).toContain('ordinary needle ordinary');
  });

  it('keeps the start of the line when the first match ends within 400 characters', () => {
    const line = 'a'.repeat(394) + 'needle' + 'b'.repeat(500) + 'needle';

    expect(workspaceWith(line).search('needle')).toEqual([
      { path: 'sample.txt', line: 1, text: line.slice(0, 400) },
    ]);
  });

  it('returns a line of 400 characters whole', () => {
    const line = 'a'.repeat(200) + 'needle' + 'b'.repeat(194);

    expect(line).toHaveLength(400);
    expect(workspaceWith(line).search('needle')).toEqual([
      { path: 'sample.txt', line: 1, text: line },
    ]);
  });

  it('takes the excerpt from the redacted line', () => {
    const hidden = 'x'.repeat(500);
    const workspace = workspaceWith(filler + 'password=' + hidden + ' needle ' + filler);
    const hits = workspace.search('needle');

    expect(hits).toHaveLength(1);
    expect(hits[0].text).toContain('password=[REDACTED] needle');
    expect(hits[0].text).not.toContain('xx');
    expect(hits[0].text).toHaveLength(400);
    expect(workspace.read('sample.txt')).toContain(hits[0].text);
    expect(workspace.search('x'.repeat(200))).toEqual([]);
  });
});
