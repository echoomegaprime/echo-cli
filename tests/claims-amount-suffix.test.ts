import { describe, expect, it } from 'vitest';
import { checkClaims, extractClaims } from '../src/code/claims.js';

const AMOUNTS = ['$1.5M', '€2.5bn', '£3.2K', 'USD 4.7B', '$1,500.5K'];

describe('currency amounts with a letter suffix', () => {
  it.each(AMOUNTS)('extracts %s as one whole claim', amount => {
    const answer = `Revenue was ${amount} last year.`;
    const start = answer.indexOf(amount);
    const end = start + amount.length;
    expect(extractClaims(answer)).toEqual([{ kind: 'quantity', value: amount, start, end }]);
    expect(answer.slice(start, end)).toBe(amount);
  });

  it.each(AMOUNTS)('verifies %s when the evidence has the same amount', amount => {
    expect(checkClaims(`Revenue was ${amount}.`, [`revenue: ${amount} in total`])).toMatchObject({
      total: 1,
      verified: 1,
      unverified: [],
    });
  });

  it.each([
    ['$1.5M', '1 invoice'],
    ['$1.5M', 'price $1 each'],
    ['€2.5bn', '2 invoices'],
    ['£3.2K', '3 invoices'],
    ['USD 4.7B', '4 invoices'],
  ])('does not verify %s from "%s"', (amount, evidence) => {
    expect(checkClaims(`Revenue was ${amount}.`, [evidence])).toMatchObject({
      total: 1,
      verified: 0,
      unverified: [{ kind: 'quantity', value: amount }],
    });
  });

  it.each([
    ['$12.50', '$12.50'],
    ['$1,500', '$1,500'],
    ['$1.5 million', '$1.5'],
  ])('still verifies %s without a letter suffix', (amount, value) => {
    const answer = `The cost is ${amount}.`;
    expect(extractClaims(answer).map(claim => claim.value)).toEqual([value]);
    expect(checkClaims(answer, [`cost: ${amount} in total`])).toMatchObject({
      total: 1,
      verified: 1,
      unverified: [],
    });
  });

  it('still does not verify $5 from $50', () => {
    expect(checkClaims('The price is $5.', ['price $50 each'])).toMatchObject({
      total: 1,
      verified: 0,
      unverified: [{ value: '$5' }],
    });
  });
});
