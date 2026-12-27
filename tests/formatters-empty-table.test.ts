import { describe, expect, it } from 'vitest';
import { formatOutput } from '../src/formatters.js';

describe('formatOutput empty table values', () => {
  it.each([[], {}])('formats %j as an empty table', value => {
    expect(() => formatOutput(value, 'table')).not.toThrow();
    expect(formatOutput(value, 'table')).toEqual(expect.any(String));
  });

  it.each([[{}], [null]])('formats %j as a table without fields', value => {
    expect(() => formatOutput(value, 'table')).not.toThrow();
    expect(formatOutput(value, 'table')).toEqual(expect.any(String));
  });

  it.each([
    { value: [null, { name: 'first' }, null, { name: 'last' }], expected: ['first', 'last'] },
    { value: [{ name: 'first' }, null, { name: 'last' }], expected: ['first', 'last'] },
    { value: [{ name: 'first' }, null], expected: ['first'] },
  ])('keeps object fields when null rows are present', ({ value, expected }) => {
    const output = formatOutput(value, 'table');
    expect(output).toContain('name');
    for (const entry of expected) expect(output).toContain(entry);
  });

  it('leaves empty values unchanged in JSON format', () => {
    expect(formatOutput([], 'json')).toBe('[]');
    expect(formatOutput({}, 'json')).toBe('{}');
    expect(formatOutput([null], 'json')).toBe('[\n  null\n]');
  });
});
