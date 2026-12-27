import { describe, expect, it } from 'vitest';
import { previewProposal } from '../src/code/review.js';
import { hash } from '../src/code/workspace.js';
import type { Proposal } from '../src/code/workspace.js';

function proposal(path: string, before: string, after: string): Proposal {
  return { id: 'invisible-character-fixture', path, before, after,
    beforeHash: hash(before), afterHash: hash(after), status: 'pending' };
}

describe('invisible characters in review diffs', () => {
  it('escapes bidi marks, format characters, and the byte order mark', () => {
    const invisible = '\u061c\u200b\u200e\u200f\u2060\ufeff';
    const before = `prefix${invisible}before\tアクセント\n`;
    const after = `prefix${invisible}after\tアクセント\n`;
    const path = `folder/${invisible}/file.txt`;
    const preview = previewProposal(proposal(path, before, after));

    for (const code of ['061c', '200b', '200e', '200f', '2060', 'feff']) {
      expect(preview.unifiedDiff).toContain(`\\u${code}`);
      expect(preview.unifiedDiff).not.toContain(String.fromCodePoint(parseInt(code, 16)));
    }
    expect(preview.unifiedDiff).toContain('prefix\\u061c\\u200b\\u200e\\u200f\\u2060\\ufeffbefore\tアクセント');
    expect(preview.unifiedDiff).toContain('a/folder/\\u061c\\u200b\\u200e\\u200f\\u2060\\ufeff/file.txt');
    expect(preview.before).toBe(before);
    expect(preview.after).toBe(after);
    expect(preview.beforeHash).toBe(hash(before));
    expect(preview.afterHash).toBe(hash(after));
    expect(preview.path).toBe(path);
  });

  it('makes dropping a leading byte order mark visible', () => {
    const before = '\ufeffline\n';
    const after = 'line\n';
    const preview = previewProposal(proposal('bom.txt', before, after));

    expect(preview.unifiedDiff).toContain('-\\ufeffline\n+line\n');
    expect(preview.unifiedDiff).not.toContain('\ufeff');
    expect(preview.before).toBe(before);
    expect(preview.after).toBe(after);
  });
});
