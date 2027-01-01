import { describe, expect, it } from 'vitest';
import { previewProposal } from '../src/code/review.js';
import { hash } from '../src/code/workspace.js';
import type { Proposal } from '../src/code/workspace.js';

function proposal(path: string, before: string, after: string): Proposal {
  return { id: 'variation-selector-fixture', path, before, after,
    beforeHash: hash(before), afterHash: hash(after), status: 'pending' };
}
function diff(path: string, removed: string, added: string): string {
  return `--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-${removed}\n+${added}\n`;
}

describe('supplementary variation selectors in review diffs', () => {
  it('escapes U+E0100 to U+E01EF in changed lines, context lines and the path', () => {
    for (let code = 0xe0100; code <= 0xe01ef; code++) {
      const raw = String.fromCodePoint(code), shown = `\\u{${code.toString(16)}}`;
      const path = `dir${raw}/file.txt`, shownPath = `dir${shown}/file.txt`;
      const before = `same${raw}\nold${raw}\nend${raw}\n`;
      const after = `same${raw}\nnew${raw}\nend${raw}\n`;

      const preview = previewProposal(proposal(path, before, after));
      expect(preview.unifiedDiff).toBe(`--- a/${shownPath}\n+++ b/${shownPath}\n@@ -1,3 +1,3 @@\n`
        + ` same${shown}\n-old${shown}\n+new${shown}\n end${shown}\n`);
      expect(preview.unifiedDiff).not.toContain(raw);
      expect(preview).toMatchObject({ path, before, after,
        beforeHash: hash(before), afterHash: hash(after) });
    }
  });

  it.each([
    ['a letter', 'a'],
    ['an emoji', String.fromCodePoint(0x1f600)],
    ['a Han character', String.fromCodePoint(0x845b)],
  ])('shows a hidden sequence directly after %s', (_name, visible) => {
    const hidden = String.fromCodePoint(0xe0100, 0xe0162, 0xe01ef);
    const preview = previewProposal(proposal('a.txt', 'old\n', `${visible}${hidden}\n`));
    expect(preview.unifiedDiff)
      .toBe(diff('a.txt', 'old', `${visible}\\u{e0100}\\u{e0162}\\u{e01ef}`));
  });

  it('keeps ordinary text as written and present escapes in their form', () => {
    const technologist = String.fromCodePoint(0x1f469, 0x200d, 0x1f4bb);
    const heart = String.fromCodePoint(0x2764, 0xfe0f);
    const text = `café 日本語 한국어 ${technologist} ${heart}`;
    const escaped = String.fromCodePoint(0x200b, 0x1b, 0xe0041);
    const preview = previewProposal(proposal('a.txt', 'old\n', `${text}${escaped}\n`));
    expect(preview.unifiedDiff)
      .toBe(diff('a.txt', 'old', `${text}\\u200b\\u001b\\u{e0041}`));
  });
});
