import { describe, expect, it } from 'vitest';
import { checkClaims, extractClaims } from '../src/code/claims.js';

const LINK = 'https://example.com/report';
const EMPHASISED = [
  `See **${LINK}** for details`,
  `See *${LINK}* for details`,
  `See **${LINK}**.`,
  `See *${LINK}*.`,
  `See **${LINK}.**`,
  `See *${LINK}.*`,
];

describe('links in Markdown emphasis', () => {
  it.each(EMPHASISED)('extracts the bare address from %s', answer => {
    const start = answer.indexOf(LINK);
    const end = start + LINK.length;
    expect(extractClaims(answer)).toEqual([{ kind: 'url', value: LINK, start, end }]);
    expect(answer.slice(start, end)).toBe(LINK);
  });

  it.each(EMPHASISED)('verifies %s against evidence with the address', answer => {
    expect(checkClaims(answer, [`Read ${LINK} first`])).toMatchObject({
      total: 1, verified: 1, unverified: [],
    });
  });

  it.each(EMPHASISED)('still reports %s when the address is not in the evidence', answer => {
    const { verified, unverified } = checkClaims(answer, ['Read https://example.com/other']);
    expect(verified).toBe(0);
    expect(unverified.map(({ kind, value }) => ({ kind, value }))).toEqual([
      { kind: 'url', value: LINK },
    ]);
  });

  it('keeps an asterisk in the middle of an address', () => {
    const link = 'https://example.com/a*b/report';
    for (const answer of [`See ${link} now`, `See **${link}** now`]) {
      expect(extractClaims(answer).map(({ value }) => value)).toEqual([link]);
      expect(checkClaims(answer, [link]).unverified).toEqual([]);
    }
  });

  it('leaves an address without emphasis as it was', () => {
    for (const answer of [`See ${LINK} now`, `See ${LINK}.`, `See (${LINK}).`]) {
      expect(extractClaims(answer).map(({ value }) => value)).toEqual([LINK]);
      expect(checkClaims(answer, [LINK]).unverified).toEqual([]);
      expect(checkClaims(answer, ['nothing']).unverified).toHaveLength(1);
    }
  });
});
