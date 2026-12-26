import { describe, expect, it } from 'vitest';
import { formatOutput } from '../src/formatters.js';

describe('formatOutput nested values', () => {
  it('renders nested objects and arrays in text format', () => {
    const out = formatOutput([
      { id: 1, meta: { active: true }, tags: ['one', 'two'] },
    ], 'text');

    expect(out).toContain('"active": true');
    expect(out).toContain('"one"');
    expect(out).not.toContain('[object Object]');
  });

  it('renders nested values and all row keys in table format', () => {
    const out = formatOutput([
      { id: 1, meta: { active: true } },
      { id: 2, extra: ['one', 'two'] },
    ], 'table');

    expect(out).toContain('meta');
    expect(out).toContain('extra');
    expect(out).toContain('{"active":true}');
    expect(out).toContain('["one","two"]');
    expect(out).not.toContain('[object Object]');
  });

  it('renders null and missing table values as empty cells', () => {
    const out = formatOutput([
      { id: 1, value: null },
      { id: 2 },
    ], 'table');

    expect(out).toContain('value');
    expect(out).not.toContain('null');
  });

  it('leaves json formatting unchanged for nested values', () => {
    const data = { meta: { active: true }, tags: ['one'] };

    expect(formatOutput(data, 'json')).toBe(JSON.stringify(data, null, 2));
  });
});
