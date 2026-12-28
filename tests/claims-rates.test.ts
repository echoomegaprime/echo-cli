import { describe, expect, it } from 'vitest';
import { checkClaims, extractClaims } from '../src/code/claims.js';

const TIME_UNITS = [
  's', 'sec', 'second', 'min', 'minute', 'h', 'hr', 'hour', 'day', 'week', 'month', 'year',
];

describe('rate claims', () => {
  it.each([
    '99 tokens/s',
    '90 km/h',
    '8 GB/s',
    '5,000 requests/min',
    '$20/month',
    '$12.50/month',
    '$20K/month',
    '$1.5M/year',
    'USD 20/month',
    ...TIME_UNITS.flatMap(unit => [`99 tokens/${unit}`, `$20/${unit}`]),
  ])('extracts %s as one quantity', rate => {
    for (const answer of [rate, `It is ${rate}.`, `It is **${rate}**, as (${rate}) says.`]) {
      const claims = extractClaims(answer);
      expect(claims).toHaveLength(answer.split(rate).length - 1);
      for (const claim of claims) {
        expect(claim).toMatchObject({ kind: 'quantity', value: rate });
        expect(answer.slice(claim.start, claim.end)).toBe(claim.value);
      }
    }
  });

  it('makes one quantity claim from a rate with a further part and from a range', () => {
    expect(extractClaims('It costs $20/month/user today.')).toEqual([
      { kind: 'quantity', value: '$20/month', start: 9, end: 18 },
    ]);
    expect(extractClaims('It moves at 10-20 km/h.')).toEqual([
      { kind: 'quantity', value: '20 km/h', start: 15, end: 22 },
    ]);
  });

  it.each([
    ['99 tokens/s', '45 tokens/s'],
    ['90 km/h', '60 km/h'],
    ['8 GB/s', '3 GB/s'],
    ['5,000 requests/min', '1200 requests/min'],
    ['$99/month', '$20/month'],
  ])('does not verify %s from "%s"', (rate, evidence) => {
    expect(checkClaims(`It is ${rate}.`, [`measured ${evidence}`])).toMatchObject({
      total: 1,
      verified: 0,
      unverified: [{ kind: 'quantity', value: rate }],
    });
  });

  it.each([
    ['$20/month', JSON.stringify({ price: 20, interval: 'month' })],
    ['$12.50/month', JSON.stringify({ price: 12.5, interval: 'month' })],
    ['45 tokens/s', JSON.stringify({ tokensPerSecond: 45 })],
    ['1,200 requests/min', '1200 requests per minute'],
    ['90 km/h', '90 km per hour'],
    ['99 tokens/s', '99 tokens/s'],
  ])('verifies %s from "%s"', (rate, evidence) => {
    expect(checkClaims(`It is ${rate}.`, [evidence])).toMatchObject({
      total: 1,
      verified: 1,
      unverified: [],
    });
  });

  it.each([
    'src/code/claims.ts',
    'cache/5m/data.json',
    'logs/24h/app.log',
    'logs/24h/day/app.log',
    'logs/2026-5m/day',
    '5m/h/data.json',
    'src/min',
    'files/day',
  ])('keeps %s as one path', path => {
    const answer = `Look in ${path} now.`;
    const end = 8 + path.length;
    expect(extractClaims(answer)).toEqual([{ kind: 'path', value: path, start: 8, end }]);
  });

  it('keeps a separate quantity and path in one sentence', () => {
    const claims = extractClaims('3 files were written to src/code/agent.ts at 8 GB/s.');
    expect(claims.map(({ kind, value }) => [kind, value])).toEqual([
      ['quantity', '3 files'],
      ['path', 'src/code/agent.ts'],
      ['quantity', '8 GB/s'],
    ]);
  });
});
