import { describe, expect, it } from 'vitest';
import { compact } from '../src/code/tools/util.js';

describe('compact long lists', () => {
  it('keeps every list item when the complete value fits', () => {
    const value = {
      skills: Array.from({ length: 25 }, (_, index) => ({ name: `skill-${index}` })),
      nested: [[...Array.from({ length: 24 }, (_, index) => `item-${index}`)]],
    };

    expect(compact(value, 6000)).toEqual(value);
  });

  it('reports the exact number of items omitted when a list is shortened', () => {
    const value = Array.from({ length: 100 }, (_, index) => `item-${index}`);
    const result = compact(value, 120);

    expect(JSON.stringify(result).length).toBeLessThanOrEqual(120);
    expect(result).toEqual(expect.arrayContaining([expect.stringMatching(/…\[\d+ more items omitted\]$/)]));
    const omitted = (result as string[]).at(-1)!;
    const kept = result as string[];
    expect(omitted).toBe(`…[${value.length - kept.length + 1} more items omitted]`);
    expect(kept.length).toBeGreaterThan(1);
  });

  it('preserves source values while shortening other fields', () => {
    const source = `https://${'a'.repeat(300)}`;
    const result = compact({ source, values: Array.from({ length: 100 }, (_, index) => `item-${index}`) }, 600);

    expect((result as { source: string }).source).toBe(source);
  });
});
