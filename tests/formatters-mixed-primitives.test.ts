import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { formatOutput } from '../src/formatters.js';

function tableCells(data: unknown): string[][] {
  return stripVTControlCharacters(formatOutput(data, 'table'))
    .split('\n')
    .filter(line => line.startsWith('│'))
    .map(line => line.split('│').slice(1, -1).map(cell => cell.trim()));
}

describe('formatOutput tables that mix objects and primitives', () => {
  it('shows primitives, including falsy ones, in the only column', () => {
    expect(tableCells([{ name: 'ready' }, 'waiting', 0, false])).toEqual([
      ['name'], ['ready'], ['waiting'], ['0'], ['false'],
    ]);
  });

  it('uses the first column and leaves the other cells blank', () => {
    expect(tableCells(['waiting', { name: 'ready', state: 'ok' }, 7, 5n])).toEqual([
      ['name', 'state'], ['waiting', ''], ['ready', 'ok'], ['7', ''], ['5', ''],
    ]);
  });

  it('keeps null and undefined rows blank and in place', () => {
    expect(tableCells([{ name: 'ready' }, null, 'waiting', undefined, 0])).toEqual([
      ['name'], ['ready'], [''], ['waiting'], [''], ['0'],
    ]);
  });

  it('replaces control characters and truncates long primitives', () => {
    expect(tableCells([{ name: 'ready' }, 'before\tafter'])[2]).toEqual(['before after']);

    const longRows = tableCells([{ name: 'ready' }, 'x'.repeat(61)]).slice(2);
    expect(longRows.map(cells => cells[0]).join('')).toBe('x'.repeat(57) + '...');

    const fittingRows = tableCells([{ name: 'ready' }, 'x'.repeat(60)]).slice(2);
    expect(fittingRows.map(cells => cells[0]).join('')).toBe('x'.repeat(60));
  });

  it('uses one column with a blank heading when the objects have no fields', () => {
    expect(tableCells([{}, 'waiting', 0])).toEqual([[''], [''], ['waiting'], ['0']]);
  });

  it.each([[[{}]], [[{}, null]], [[{}, undefined]]])(
    'returns an empty string without fields or primitives (case %#)',
    value => {
      expect(formatOutput(value, 'table')).toBe('');
    },
  );

  it('joins arrays of only primitives with commas', () => {
    expect(formatOutput(['a', 'b'], 'table')).toBe('a,b');
    expect(formatOutput([0, false, null, 'c\td'], 'table')).toBe('0,false,,c d');
    expect(formatOutput([Symbol('a'), 'b'], 'table')).toBe('Symbol(a),b');
  });

  it('leaves text and json output of mixed arrays unchanged', () => {
    const data = [{ name: 'ready' }, 'waiting', 0, false];
    expect(stripVTControlCharacters(formatOutput(data, 'text')))
      .toBe('[1]\n  name: ready\n\n  waiting\n\n  0\n\n  false');
    expect(formatOutput(data, 'json')).toBe(JSON.stringify(data, null, 2));
  });
});
