import { describe, expect, it } from 'vitest';
import { checkClaims } from '../src/code/claims.js';

describe('quantity claim separators', () => {
  it('keeps compact JSON values separate', () => {
    const evidence = '[1200,450]';

    expect(checkClaims('1200 ms and 450 ms', [evidence])).toMatchObject({
      total: 2,
      verified: 2,
      unverified: [],
    });
    expect(checkClaims('1200450 rows', [evidence])).toMatchObject({
      total: 1,
      verified: 0,
      unverified: [{ value: '1200450 rows' }],
    });
  });

  it('keeps CSV values separate', () => {
    expect(checkClaims('120 rows', ['2026-01-05,120'])).toMatchObject({
      total: 1,
      verified: 1,
      unverified: [],
    });
  });

  it('normalizes well formed grouped numbers without joining separate values', () => {
    for (const [answer, evidence] of [
      ['1200 rows', '1,200'],
      ['1,200 rows', '1200'],
      ['1200000 rows', '1,200,000'],
      ['1,200,000 rows', '1200000'],
      ['$1200.50', '$1,200.50'],
    ]) {
      expect(checkClaims(answer, [evidence]).unverified).toEqual([]);
    }

    expect(checkClaims('450 rows', ['1,450 rows']).unverified).toEqual([{ kind: 'quantity', value: '450 rows', start: 0, end: 8 }]);
  });
});
