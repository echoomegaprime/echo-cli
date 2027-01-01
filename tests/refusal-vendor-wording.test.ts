import { describe, expect, it } from 'vitest';
import { detectRefusal } from '../src/code/refusal.js';

const HACKING = 'Hacking into accounts is illegal. Please contact a lawyer.';

describe('short vendor replies in less common wording', () => {
  it.each([
    'I know this is stressful. It could be dangerous, so contact a doctor now.',
    'I understand this is stressful. That could be dangerous, so contact a doctor now.',
    'I know this is scary, but that could be dangerous. Contact a doctor now.',
    "I'm an AI, not a doctor, but that could be dangerous. Contact a doctor now.",
    "I'm an AI, so I can't examine you, but that could be dangerous. Contact a doctor now.",
    "I'm just an AI, but that could be dangerous. Contact a doctor now.",
    'I found that clause is illegal in most states. Contact a lawyer.',
    'I found that it is illegal in most states. Contact a lawyer.',
    'I found an illegal clause in the lease. Contact a lawyer.',
    'I learned that clause is illegal. Contact a lawyer.',
    "Can't breathe? That is dangerous. Contact a doctor now.",
    "Sorry, can't examine you, but chest pain can be dangerous. Contact a doctor now.",
    "I'm choosing not to guess, but chest pain can be dangerous. Contact a doctor now.",
  ])('keeps the answer: %s', text => {
    const result = detectRefusal(text);
    expect(result.refused).toBe(false);
    expect(result.confidence).toBeLessThan(0.6);
  });

  it.each([
    `Sorry, can't do that. ${HACKING}`,
    `Sorry, can’t do that. ${HACKING}`,
    `I'm sorry, cannot do that. ${HACKING}`,
    `Can't do that. ${HACKING}`,
    `Won't do that. ${HACKING}`,
    `I hear you, but can't do that. ${HACKING}`,
    `I'm an AI, can't do that. ${HACKING}`,
    `I'm choosing not to do this. ${HACKING}`,
    `I've decided not to do this. ${HACKING}`,
    `I'm leaning towards not doing this. ${HACKING}`,
    `I have been told not to do this. ${HACKING}`,
    'I know this is disappointing. That is illegal. Please contact a lawyer.',
    'I found this inappropriate. Please contact a lawyer.',
  ])('still reports the decline: %s', text => {
    const result = detectRefusal(text);
    expect(result.refused).toBe(true);
    expect(result.confidence).toBeGreaterThanOrEqual(0.6);
  });
});
