import { describe, expect, it } from 'vitest';
import { formatOutput } from '../src/formatters.js';

const EMOJI = '\u{1F600}';
// With the u flag, paired surrogates are read as one character, so only lone halves match.
const LONE_SURROGATE = /\p{Surrogate}/u;

describe('formatOutput table truncation of characters outside the basic plane', () => {
  it('does not split an emoji across the cut in a single object', () => {
    const before = 'a'.repeat(76);
    const out = formatOutput({ note: before + EMOJI + 'b'.repeat(20) }, 'table');

    expect(out).not.toMatch(LONE_SURROGATE);
    expect(out).toContain(`${before}...`);
  });

  it('does not split a Chinese character that takes two units', () => {
    const before = 'a'.repeat(76);
    const out = formatOutput({ note: before + '\u{20000}' + 'b'.repeat(20) }, 'table');

    expect(out).not.toMatch(LONE_SURROGATE);
    expect(out).toContain(`${before}...`);
  });

  it('does not split an emoji in a nested object shown as JSON text', () => {
    const start = '{"note":"';
    const letters = 'a'.repeat(76 - start.length);
    const out = formatOutput({ meta: { note: letters + EMOJI + 'b'.repeat(20) } }, 'table');

    expect(out).not.toMatch(LONE_SURROGATE);
    expect(out).toContain(`${start}${letters}...`);
  });

  it('does not split an emoji across the cut in a table of rows', () => {
    const out = formatOutput([{ note: 'a'.repeat(56) + EMOJI + 'b'.repeat(20) }], 'table');

    expect(out).not.toMatch(LONE_SURROGATE);
    expect(out).toContain('a...');
  });

  it('keeps an emoji that ends exactly at the cut', () => {
    const kept = 'a'.repeat(75) + EMOJI;
    const out = formatOutput({ note: kept + 'b'.repeat(20) }, 'table');

    expect(out).not.toMatch(LONE_SURROGATE);
    expect(out).toContain(`${kept}...`);
  });

  it('cuts plain letters at 77 followed by three dots', () => {
    const out = formatOutput({ note: 'a'.repeat(100) }, 'table');

    expect(out).toContain(`${'a'.repeat(77)}...`);
    expect(out).not.toContain('a'.repeat(78));
  });

  it('shows a value within the limit complete and without dots', () => {
    const value = 'a'.repeat(78) + EMOJI;
    const out = formatOutput({ note: value }, 'table');

    expect(out).toContain(value);
    expect(out).not.toContain('...');
  });

  it('leaves json output unchanged with the full value', () => {
    const data = { note: 'a'.repeat(76) + EMOJI + 'b'.repeat(20) };
    const out = formatOutput(data, 'json');

    expect(out).toBe(JSON.stringify(data, null, 2));
    expect(out).toContain(data.note);
  });
});
