import { checkClaims, extractClaims } from '../src/code/claims.js';
import { describe, expect, it } from 'vitest';

const expressions = ['and/or', 'either/or', 'he/she', 'she/he', 'him/her', 'his/her', 'yes/no', 'n/a', '24/7'];

describe('ordinary slash expressions', () => {
  it('does not claim the listed expressions regardless of case or surrounding punctuation', () => {
    const answer = expressions.map((value, index) => {
      const shown = index % 2 === 0 ? value.toUpperCase() : value;
      return index % 3 === 0 ? `(${shown}),` : `${shown}.`;
    }).join(' ');

    expect(extractClaims(answer)).toEqual([]);
    expect(checkClaims(answer, ['unrelated evidence'])).toMatchObject({
      total: 0,
      verified: 0,
      unverified: [],
    });
  });

  it('keeps other slash values as path claims', () => {
    expect(extractClaims('Use src/min and src/prime.')).toEqual([
      { kind: 'path', value: 'src/min', start: 4, end: 11 },
      { kind: 'path', value: 'src/prime', start: 16, end: 25 },
    ]);
  });

  it('keeps ordinary expressions inside longer paths as one complete path claim', () => {
    expect(extractClaims('See docs/and/or/list.txt and src/yes/no.ts.')).toEqual([
      { kind: 'path', value: 'docs/and/or/list.txt', start: 4, end: 24 },
      { kind: 'path', value: 'src/yes/no.ts', start: 29, end: 42 },
    ]);
    expect(extractClaims('The folder is and/or/.')).toEqual([
      { kind: 'path', value: 'and/or', start: 14, end: 20 },
    ]);
  });

  it('finds a real path beside an ordinary expression with exact offsets', () => {
    const answer = 'Use and/or, then inspect src/prime/config.';
    const path = 'src/prime/config';
    const start = answer.indexOf(path);

    expect(extractClaims(answer)).toEqual([
      { kind: 'path', value: path, start, end: start + path.length },
    ]);
    expect(checkClaims(answer, ['nothing']).unverified).toEqual([
      { kind: 'path', value: path, start, end: start + path.length },
    ]);
  });
});
