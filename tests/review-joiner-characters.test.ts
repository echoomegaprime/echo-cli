import { describe, expect, it } from 'vitest';
import { previewProposal } from '../src/code/review.js';
import { hash } from '../src/code/workspace.js';
import type { Proposal } from '../src/code/workspace.js';

function proposal(path: string, before: string, after: string): Proposal {
  return { id: 'joiner-character-fixture', path, before, after,
    beforeHash: hash(before), afterHash: hash(after), status: 'pending' };
}
function diff(path: string, removed: string, added: string): string {
  return `--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-${removed}\n+${added}\n`;
}

describe('joiner, vowel, selector and musical format characters in review diffs', () => {
  it.each([
    [0x034f, '\\u034f'],
    [0x17b4, '\\u17b4'],
    [0x17b5, '\\u17b5'],
    [0x180b, '\\u180b'],
    [0x180c, '\\u180c'],
    [0x180d, '\\u180d'],
    [0x180f, '\\u180f'],
    [0x1d173, '\\u{1d173}'],
    [0x1d174, '\\u{1d174}'],
    [0x1d175, '\\u{1d175}'],
    [0x1d176, '\\u{1d176}'],
    [0x1d177, '\\u{1d177}'],
    [0x1d178, '\\u{1d178}'],
    [0x1d179, '\\u{1d179}'],
    [0x1d17a, '\\u{1d17a}'],
  ])('escapes code point %i as %s in changed lines, context lines and the path', (code, shown) => {
    const raw = String.fromCodePoint(code);
    const path = `dir${raw}/file.ts`, shownPath = `dir${shown}/file.ts`;
    const before = `same${raw}\nold${raw}\nend${raw}\n`;
    const after = `same${raw}\nnew${raw}\nend${raw}\n`;

    const preview = previewProposal(proposal(path, before, after));
    expect(preview.unifiedDiff).toBe(`--- a/${shownPath}\n+++ b/${shownPath}\n@@ -1,3 +1,3 @@\n`
      + ` same${shown}\n-old${shown}\n+new${shown}\n end${shown}\n`);
    expect(preview.unifiedDiff).not.toContain(raw);
    expect(preview).toMatchObject({ path, before, after,
      beforeHash: hash(before), afterHash: hash(after) });
  });

  it('shows a name that changes only by a hidden joiner', () => {
    const hidden = `user${String.fromCodePoint(0x034f)}`;
    const preview = previewProposal(proposal('a.ts', 'user\n', `${hidden}\n`));
    expect(preview.unifiedDiff).toBe(diff('a.ts', 'user', 'user\\u034f'));
  });

  it.each([
    ['a combining accent', [0x65, 0x0301]],
    ['Khmer letters and a visible vowel', [0x1781, 0x17d2, 0x1798, 0x17c2, 0x179a, 0x17b3, 0x17b6]],
    ['Mongolian letters and a digit', [0x182e, 0x1823, 0x1829, 0x182d, 0x1823, 0x182f, 0x1810]],
    ['visible musical symbols', [0x1d11e, 0x1d15f, 0x1d172, 0x1d17b]],
    ['Japanese and Korean text', [0x65e5, 0x672c, 0x8a9e, 0x20, 0xd55c, 0xad6d, 0xc5b4]],
    ['a joined emoji', [0x1f469, 0x200d, 0x1f4bb]],
    ['a heart with a variation selector', [0x2764, 0xfe0f]],
    ['Persian text with a non-joiner', [0x0645, 0x06cc, 0x200c, 0x062e, 0x0648, 0x0627, 0x0647]],
  ])('keeps %s as written', (_name, codes) => {
    const text = String.fromCodePoint(...codes);
    const preview = previewProposal(proposal('a.txt', 'old\n', `${text}\n`));
    expect(preview.unifiedDiff).toBe(diff('a.txt', 'old', text));
  });

  it('keeps present escapes in their form', () => {
    const escaped = String.fromCodePoint(0x200b, 0x180e, 0x1b);
    const preview = previewProposal(proposal('a.txt', 'old\n', `text${escaped}\n`));
    expect(preview.unifiedDiff).toBe(diff('a.txt', 'old', 'text\\u200b\\u180e\\u001b'));
  });
});
