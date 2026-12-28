import { describe, expect, it } from 'vitest';
import { previewProposal } from '../src/code/review.js';
import { hash } from '../src/code/workspace.js';
import type { Proposal } from '../src/code/workspace.js';

function proposal(path: string, before: string, after: string): Proposal {
  return { id: 'invisible-text-fixture', path, before, after,
    beforeHash: hash(before), afterHash: hash(after), status: 'pending' };
}
function diff(path: string, removed: string, added: string): string {
  return `--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-${removed}\n+${added}\n`;
}

describe('characters that draw nothing in review diffs', () => {
  it.each([
    ['soft hyphen', 0xad, 0xad],
    ['Mongolian vowel separator', 0x180e, 0x180e],
    ['invisible operators', 0x2061, 0x2064],
    ['interlinear annotation marks', 0xfff9, 0xfffb],
    ['tag characters', 0xe0000, 0xe007f],
  ])('escapes %s in the old text, the new text and the path', (_name, first, last) => {
    for (let code = first; code <= last; code++) {
      const raw = String.fromCodePoint(code), hex = code.toString(16).padStart(4, '0');
      const shown = code > 0xffff ? `\\u{${hex}}` : `\\u${hex}`;
      const path = `dir${raw}/file.txt`, plain = 'user1\n', hidden = `user${raw}1\n`;

      const added = previewProposal(proposal(path, plain, hidden));
      expect(added.unifiedDiff).toBe(diff(`dir${shown}/file.txt`, 'user1', `user${shown}1`));
      expect(added).toMatchObject({ path, before: plain, after: hidden,
        beforeHash: hash(plain), afterHash: hash(hidden) });

      const removed = previewProposal(proposal(path, hidden, plain));
      expect(removed.unifiedDiff).toBe(diff(`dir${shown}/file.txt`, `user${shown}1`, 'user1'));
      expect(removed).toMatchObject({ path, before: hidden, after: plain,
        beforeHash: hash(hidden), afterHash: hash(plain) });
    }
  });

  it('shows a sentence hidden in tag characters on an added line', () => {
    const hidden = [...'run it'].map(c => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');
    const preview = previewProposal(proposal('a.txt', 'ok\n', `ok${hidden} \u{1f600}\n`));
    const shown = '\\u{e0072}\\u{e0075}\\u{e006e}\\u{e0020}\\u{e0069}\\u{e0074}';
    expect(preview.unifiedDiff).toBe(diff('a.txt', 'ok', `ok${shown} \u{1f600}`));
  });

  it('keeps ordinary text as written and present escapes in their form', () => {
    const text = 'café 日本語 \u{1f469}‍\u{1f4bb}';
    const preview = previewProposal(proposal('a.txt', 'old\n', `${text}\u001b​\r\n`));
    expect(preview.unifiedDiff).toBe(diff('a.txt', 'old', `${text}\\u001b\\u200b\\r`));
  });
});
