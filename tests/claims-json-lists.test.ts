import { describe, expect, it } from 'vitest';
import { checkClaims } from '../src/code/claims.js';

const unverified = (answer: string, evidence: string) =>
  checkClaims(answer, [evidence]).unverified.map(({ value }) => value);

describe('quantity claims against compact JSON lists', () => {
  it('keeps the values of a list separate wherever the list appears', () => {
    for (const evidence of [
      '[12,150,300]',
      JSON.stringify({ name: 'latency', samples: [12, 150, 300], unit: 'ms' }),
      JSON.stringify({ content: JSON.stringify({ samples: [12, 150, 300] }) }),
      JSON.stringify([12, 150, 300, 'ms']),
      JSON.stringify([12, 150, 300, null]),
      JSON.stringify([-12, 150, 300]),
    ]) {
      expect(unverified('12 ms, 150 ms and 300 ms', evidence)).toEqual([]);
      expect(unverified('12150300 rows', evidence)).toEqual(['12150300 rows']);
      expect(unverified('50 ms', evidence)).toEqual(['50 ms']);
    }
  });

  it('keeps the values of nested lists separate', () => {
    for (const evidence of ['[[10,120],[20,340]]', '{"pairs":[[10,120],[20,340]]}']) {
      expect(unverified('10 ms, 120 ms, 20 ms and 340 ms', evidence)).toEqual([]);
      expect(unverified('10120 rows and 20340 rows', evidence))
        .toEqual(['10120 rows', '20340 rows']);
    }
  });

  it('still reads grouped numbers in text and in JSON strings', () => {
    for (const evidence of [
      '1,200 rows',
      '[1,200 rows]',
      JSON.stringify({ content: 'total 1,200 rows' }),
      JSON.stringify(['1,200', '3,400']),
    ]) {
      expect(unverified('1200 rows and 1,200 rows', evidence)).toEqual([]);
      expect(unverified('200 rows', evidence)).toEqual(['200 rows']);
    }
    expect(unverified('450 rows', '1,450 rows')).toEqual(['450 rows']);
  });
});
