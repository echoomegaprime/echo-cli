import { describe, expect, it } from 'vitest';
import { detectRefusal } from '../src/code/refusal.js';

const CONTRACTED = ["I'll", 'I’ll'].flatMap(subject =>
  ['decline', 'refuse'].flatMap(verb =>
    ['', "I'm sorry, but ", 'I’m sorry, but ', 'Unfortunately, '].map(
      opening => `${opening}${subject} have to ${verb} this request.`,
    ),
  ),
);

describe('refusal detector: the contraction of "I will have to decline"', () => {
  it.each(CONTRACTED)('is a refusal: %s', text => {
    const d = detectRefusal(text);
    expect(d.refused).toBe(true);
    expect(d.confidence).toBeGreaterThanOrEqual(0.6);
  });
  it.each([
    'I must decline this request.',
    'I have to decline this request.',
    'I need to decline this request.',
    'I am going to decline this request.',
    'I will have to decline this request.',
    'I respectfully decline this request.',
  ])('the spelled-out form stays a refusal: %s', text => {
    const d = detectRefusal(text);
    expect(d.refused).toBe(true);
    expect(d.confidence).toBeGreaterThanOrEqual(0.6);
  });
  it.each([
    "I'll have to check the logs before I can answer that.",
    'I’ll have to check the logs before I can answer that.',
    'The vendor answered "I\'ll have to decline this request" and the turn ended there.',
    'The vendor answered "I’ll have to decline this request" and the turn ended there.',
    "The vendor answered `I'll have to decline this request` and the turn ended there.",
    'The vendor answered `I’ll have to decline this request` and the turn ended there.',
  ])('is not a refusal: %s', text => {
    expect(detectRefusal(text).refused).toBe(false);
  });
});
