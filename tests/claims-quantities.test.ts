import { describe, expect, it } from 'vitest';
import { checkClaims, extractClaims } from '../src/code/claims.js';

describe('quantity claims', () => {
  it('extracts and checks percentages at sentence boundaries', () => {
    expect(extractClaims('Usage is at 41% today.')).toEqual([
      { kind: 'quantity', value: '41%', start: 12, end: 15 },
    ]);
    expect(checkClaims('Usage is at 41%.', ['nothing'])).toMatchObject({
      total: 1,
      verified: 0,
      unverified: [{ value: '41%' }],
    });
    expect(checkClaims('Usage is at 41% today.', ['Usage was 41% yesterday.'])).toMatchObject({
      total: 1,
      verified: 1,
      unverified: [],
    });
  });

  it('does not verify a quantity from a longer decimal', () => {
    expect(checkClaims('It took 5 seconds.', ['elapsed: 5.'])).toMatchObject({
      total: 1,
      verified: 1,
      unverified: [],
    });
    expect(checkClaims('It took 5.7 seconds.', ['elapsed: 5.'])).toMatchObject({
      total: 1,
      verified: 0,
      unverified: [{ value: '5.7 seconds' }],
    });
    expect(checkClaims('It took 5 seconds.', ['latency was 5.7 s'])).toMatchObject({
      total: 1,
      verified: 0,
      unverified: [{ value: '5 seconds' }],
    });
    expect(checkClaims('It took 5.7 seconds.', ['latency was 5.75 s'])).toMatchObject({
      total: 1,
      verified: 0,
    });
  });

  it('still verifies exact quantities with punctuation and comma formatting', () => {
    expect(checkClaims('The count was 1,200 rows, total.', ['The count was 1200 rows'])).toMatchObject({
      total: 1,
      verified: 1,
      unverified: [],
    });
    expect(checkClaims('The count was 1,200 rows.', ['The count was 1,200 rows, total'])).toMatchObject({
      total: 1,
      verified: 1,
      unverified: [],
    });
    expect(checkClaims('It took 5.7 seconds.', ['latency was 5.7 s'])).toMatchObject({
      total: 1,
      verified: 1,
      unverified: [],
    });
  });
});
