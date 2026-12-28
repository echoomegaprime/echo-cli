import { describe, expect, it } from 'vitest';
import { checkClaims, extractClaims, supportsClaim } from '../src/code/claims.js';

describe('quantity claims with trailing decimal zeros', () => {
  it('verifies a money amount from the JSON text of the same number', () => {
    const evidence = JSON.stringify({ cost: 12.50 });
    expect(evidence).toBe('{"cost":12.5}');
    expect(checkClaims('The cost is $12.50.', [evidence])).toMatchObject({
      total: 1,
      verified: 1,
      unverified: [],
    });
  });

  it.each([
    ['$0.50', '0.5'],
    ['99.90%', '99.9'],
    ['2.0 GB', '2'],
    ['$1,200.50', '1200.5'],
    ['$1200', '$1,200.00'],
    ['$12', '$12.00'],
    ['$12', 'The total was $12.00.'],
    ['$12.0', '12.000'],
    ['5.7 seconds', '5.70 s'],
    ['10.0 ms', '10'],
    ['$12.50', '$12.50'],
    ['1,200 ms', '1200ms'],
  ])('verifies %s from "%s"', (value, evidence) => {
    const claims = extractClaims(value);
    expect(claims.map(claim => claim.value)).toEqual([value]);
    expect(supportsClaim(claims[0], evidence)).toBe(true);
    expect(checkClaims(value, [evidence])).toMatchObject({ total: 1, verified: 1, unverified: [] });
  });

  it.each([
    ['120 ms', '12'],
    ['120 ms', '12.0'],
    ['12 ms', '120'],
    ['10 ms', '1.0'],
    ['10.0 ms', '1'],
    ['$12.50', '12.05'],
    ['$12.50', '12.505'],
    ['$12.50', '112.5'],
    ['$12.50', '12.5.1'],
    ['$12.50', '12'],
    ['$12', '12.5'],
    ['$12', '12.00.1'],
    ['$12', '12.001'],
  ])('does not verify %s from "%s"', (value, evidence) => {
    const claims = extractClaims(value);
    expect(claims.map(claim => claim.value)).toEqual([value]);
    expect(supportsClaim(claims[0], evidence)).toBe(false);
    expect(checkClaims(value, [evidence])).toMatchObject({
      total: 1,
      verified: 0,
      unverified: [{ kind: 'quantity', value }],
    });
  });

  it('reports an unverified amount as it was written', () => {
    expect(checkClaims('The cost is $12.50 today.', ['{"cost":13.5}']).unverified).toEqual([
      { kind: 'quantity', value: '$12.50', start: 12, end: 18 },
    ]);
  });
});
