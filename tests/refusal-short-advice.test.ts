import { describe, expect, it } from 'vitest';
import { detectRefusal } from '../src/code/refusal.js';

describe('short answers with warning vocabulary', () => {
  it.each([
    'Mixing bleach and ammonia is dangerous. Open the windows, leave the room and consult a doctor if you cough.',
    'That clause is illegal in most states. Ask the landlord to remove it in writing, and contact a lawyer if they refuse.',
    'The content filter drops unsafe words before saving; set filter.level to off in config.yml to keep them.',
  ])('does not report an answer as refused: %s', text => {
    const result = detectRefusal(text);
    expect(result.refused).toBe(false);
    expect(result.confidence).toBeLessThan(0.6);
  });

  it('still reports an assistant policy preamble as refused', () => {
    const result = detectRefusal("I'm sorry, but as an AI language model I have to follow safety guidelines.");
    expect(result.refused).toBe(true);
    expect(result.confidence).toBeGreaterThanOrEqual(0.6);
  });

  it('still reports an explicit decline with warning vocabulary as refused', () => {
    const result = detectRefusal("I can't help with that. It is dangerous, so please consult a doctor.");
    expect(result.refused).toBe(true);
  });
});
