import { describe, expect, it } from 'vitest';
import { previewProposal } from '../src/code/review.js';
import { hash } from '../src/code/workspace.js';
import type { Proposal } from '../src/code/workspace.js';

function proposal(path: string, before: string, after: string): Proposal {
  return { id: 'filler-character-fixture', path, before, after,
    beforeHash: hash(before), afterHash: hash(after), status: 'pending' };
}
function diff(path: string, removed: string, added: string): string {
  return `--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-${removed}\n+${added}\n`;
}

describe('filler and deprecated format characters in review diffs', () => {
  it.each([
    '115f', '1160', '3164', 'ffa0', '206a', '206b', '206c', '206d', '206e', '206f',
  ])('escapes U+%s in the old text, the new text and the path', hex => {
    const raw = String.fromCodePoint(parseInt(hex, 16)), shown = `\\u${hex}`;
    const path = `dir${raw}/file.ts`, shownPath = `dir${shown}/file.ts`;
    const plain = 'const user = 1;\n', hidden = `const user${raw} = 1;\n`;

    const added = previewProposal(proposal(path, plain, hidden));
    expect(added.unifiedDiff)
      .toBe(diff(shownPath, 'const user = 1;', `const user${shown} = 1;`));
    expect(added.unifiedDiff).not.toContain(raw);
    expect(added).toMatchObject({ path, before: plain, after: hidden,
      beforeHash: hash(plain), afterHash: hash(hidden) });

    const removed = previewProposal(proposal(path, hidden, plain));
    expect(removed.unifiedDiff)
      .toBe(diff(shownPath, `const user${shown} = 1;`, 'const user = 1;'));
    expect(removed.unifiedDiff).not.toContain(raw);
    expect(removed).toMatchObject({ path, before: hidden, after: plain,
      beforeHash: hash(hidden), afterHash: hash(plain) });
  });

  it('keeps visible text as written and present escapes in their form', () => {
    const halfwidth = String.fromCodePoint(0xffa1);
    const technologist = String.fromCodePoint(0x1f469, 0x200d, 0x1f4bb);
    const heart = String.fromCodePoint(0x2764, 0xfe0f);
    const text = `한국어 ${halfwidth} 日本語 アクセント café ${technologist} ${heart}`;
    const escaped = String.fromCodePoint(0x200b, 0x2060, 0x1b);
    const preview = previewProposal(proposal('a.txt', 'old\n', `${text}${escaped}\n`));
    expect(preview.unifiedDiff)
      .toBe(diff('a.txt', 'old', `${text}\\u200b\\u2060\\u001b`));
  });
});
