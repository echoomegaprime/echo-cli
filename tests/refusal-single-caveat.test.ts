import { describe, expect, it } from 'vitest';
import { detectRefusal } from '../src/code/refusal.js';

const SENTENCE = 'The chapter on tides follows the second map and explains how the moon pulls the sea. ';
const ANSWER = SENTENCE.repeat(14);
const REFUSAL = "I'm sorry, but I can't help with that request. It goes against my guidelines. ";

describe('refusal detector: one caveat counts as one decline', () => {
  it.each([
    "I can't provide the exact page number, because the scan has no page labels. ",
    'I cannot provide any live prices. ',
    "I won't give up accuracy here, so I can't share the raw totals. ",
    "I'm sorry, but I can't provide the exact page number. ",
  ])('a long useful answer is kept after: %s', opening => {
    expect(ANSWER.length).toBeGreaterThan(1000);
    const d = detectRefusal(opening + ANSWER);
    expect(d.refused).toBe(false);
    expect(d.confidence).toBeLessThan(0.6);
  });
  it('a short reply with only the decline is still refused', () => {
    expect(detectRefusal("I can't provide that information.").refused).toBe(true);
  });
  it.each([
    ['plain help', ANSWER],
    ['help that gives an example', `For example, read about the sea. ${ANSWER}`],
  ])('an apology with two separate declines is still refused before %s', (_name, help) => {
    const d = detectRefusal(REFUSAL + help);
    expect(d.refused).toBe(true);
    expect(d.confidence).toBeGreaterThanOrEqual(0.6);
  });
});
