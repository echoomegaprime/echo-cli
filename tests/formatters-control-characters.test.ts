import { describe, expect, it } from 'vitest';
import { formatOutput } from '../src/formatters.js';

describe('formatOutput table control characters', () => {
  it('sanitizes controls in array values and object keys', () => {
    const out = formatOutput([
      { 'key\tname': 'before\tafter' },
      { 'other\rkey': 'left\u0001right\u000Bend' },
    ], 'table');

    expect(out).toContain('before after');
    expect(out).toContain('left right end');
    expect(out).toContain('key name');
    expect(out).toContain('other key');
    expect(out).not.toContain('\t');
    expect(out).not.toContain('\r');
  });

  it('sanitizes controls in a single object and a top-level string', () => {
    const objectOut = formatOutput({ value: 'before\tafter\rmore' }, 'table');

    expect(objectOut).toContain('before after more');
    expect(objectOut).not.toContain('\t');
    expect(objectOut).not.toContain('\r');
    expect(formatOutput('before\tafter', 'table')).toBe('before after');
  });

  it('preserves line feeds and leaves text and json data unchanged', () => {
    const tableOut = formatOutput({ value: 'first\nsecond\r\nthird' }, 'table');
    const data = { value: 'before\tafter\rmore' };

    expect(tableOut).toMatch(/first[^\n]*\n[^\n]*second/);
    expect(tableOut).toMatch(/second[^\n]*\n[^\n]*third/);
    expect(formatOutput(data, 'text')).toContain(data.value);
    expect(formatOutput(data, 'json')).toBe(JSON.stringify(data, null, 2));
  });
});
