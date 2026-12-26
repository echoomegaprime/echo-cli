import { describe, expect, it } from 'vitest';
import { redactDeep } from '../src/code/tools/util.js';

describe('redactDeep', () => {
  it('redacts quoted secrets without throwing', () => {
    const result = redactDeep({ text: 'password: "quoted-secret"' });

    expect(result).toEqual({ text: 'password: "[REDACTED]"' });
    expect(JSON.stringify(result)).not.toContain('quoted-secret');
  });

  it('preserves non-secret JSON-compatible values and redacts nested strings', () => {
    const input = {
      text: 'ordinary text',
      count: 3,
      enabled: true,
      nested: ['password: plain-secret', null],
    };

    expect(redactDeep(input)).toEqual({
      text: 'ordinary text',
      count: 3,
      enabled: true,
      nested: ['password: [REDACTED]', null],
    });
  });

  it('returns null for undefined', () => {
    expect(redactDeep(undefined)).toBeNull();
  });
});
