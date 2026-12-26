import { describe, expect, it } from 'vitest';
import { checkClaims } from '../src/code/claims.js';

describe('claim number boundaries', () => {
  it('does not verify quantities that are part of longer numbers', () => {
    expect(checkClaims('It took 5 ms.', ['elapsed 15 ms.']).unverified.map(({ value }) => value)).toEqual(['5 ms']);
    expect(checkClaims('Usage is 41%.', ['usage 141% of plan']).unverified.map(({ value }) => value)).toEqual(['41%']);
    expect(checkClaims('The price is $5.', ['price $50 each']).unverified.map(({ value }) => value)).toEqual(['$5']);
  });

  it('does not verify a ticket number that starts a longer ticket number', () => {
    expect(checkClaims('Ticket #123 is ready.', ['Look at #12345']).unverified.map(({ value }) => value)).toEqual(['#123']);
  });

  it('verifies whole quantities and tickets with formatting or different units', () => {
    for (const [answer, evidence] of [
      ['15 ms', '15 ms'],
      ['$50', '$50'],
      ['1,200 ms', '1200ms'],
      ['1,200ms', '1,200ms'],
      ['714 ms', 'calibration=714'],
      ['Ticket #123', 'ticket 123'],
      ['Ticket #123', '#123'],
    ]) {
      expect(checkClaims(answer, [evidence]).unverified).toEqual([]);
    }
  });
});
