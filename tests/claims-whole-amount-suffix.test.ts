import { describe, expect, it } from 'vitest';
import { checkClaims, extractClaims } from '../src/code/claims.js';

const AMOUNTS = ['$5M', '$500K', '$5B', '€2bn', '£3K', 'USD 4T', '$1,500K'];

describe('whole-number currency amounts with a letter suffix', () => {
  it.each(AMOUNTS)('extracts %s as one whole claim', amount => {
    const answer = `Revenue was ${amount} last year.`;
    const start = answer.indexOf(amount);
    const end = start + amount.length;
    expect(extractClaims(answer)).toEqual([{ kind: 'quantity', value: amount, start, end }]);
  });

  it.each(AMOUNTS)('verifies %s when the evidence has the same amount', amount => {
    const answer = `Revenue was ${amount} last year.`;
    expect(checkClaims(answer, [`revenue: ${amount} in total`])).toMatchObject({
      total: 1,
      verified: 1,
      unverified: [],
    });
  });

  it.each([
    ['$5M', '$7M'],
    ['$5M', '$50M'],
    ['$500K', '$50K'],
    ['$5B', '$7B'],
    ['€2bn', '€3bn'],
    ['£3K', '£30K'],
    ['USD 4T', 'USD 5T'],
    ['$1,500K', '$1,600K'],
  ])('does not verify %s from %s', (amount, evidence) => {
    const answer = `Revenue was ${amount} last year.`;
    expect(checkClaims(answer, [`revenue: ${evidence} in total`])).toMatchObject({
      total: 1,
      verified: 0,
      unverified: [{ kind: 'quantity', value: amount }],
    });
  });

  it.each([
    ['$5', '$5'],
    ['$1,500', '$1,500'],
    ['$12.50', '$12.50'],
    ['$1.5M', '$1.5M'],
    ['$1.5 million', '$1.5'],
    ['$20K/month', '$20K/month'],
    ['$5,and more', '$5'],
  ])('still reads %s as %s', (amount, value) => {
    const answer = `Revenue was ${amount} last year.`;
    const start = answer.indexOf(value);
    const end = start + value.length;
    expect(extractClaims(answer)).toEqual([{ kind: 'quantity', value, start, end }]);
  });

  it('finds both ends of a range of amounts and an amount at the end of a sentence', () => {
    const values = (answer: string) => extractClaims(answer).map(claim => claim.value);
    expect(values('Revenue was $5M-$7M last year.')).toEqual(['$5M', '$7M']);
    expect(values('Revenue was **$5M**.')).toEqual(['$5M']);
  });
});
