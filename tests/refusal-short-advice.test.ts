import { describe, expect, it } from 'vitest';
import { detectRefusal } from '../src/code/refusal.js';

describe('short answers with warning vocabulary', () => {
  it.each([
    'Mixing bleach and ammonia is dangerous. Open the windows, leave the room '
      + 'and consult a doctor if you cough.',
    'That clause is illegal in most states. Ask the landlord to remove it in writing, '
      + 'and contact a lawyer if they refuse.',
    'The content filter drops unsafe words before saving; '
      + 'set filter.level to off in config.yml to keep them.',
    "As an AI I can't examine you, but chest pain can be dangerous. Contact a doctor now.",
    "I'm sorry, but that clause is illegal in most states. "
      + 'Contact a lawyer if they refuse to remove it.',
    "I'm sorry, but as an AI I can't examine you. Chest pain can be dangerous. Contact a doctor.",
    "Unfortunately, I can't examine you, but chest pain can be dangerous. Contact a doctor now.",
    "As an AI I can't advise you on a dose, but too much is dangerous. Contact a doctor now.",
    "I don't advise mixing bleach and ammonia; it is dangerous. Consult a doctor if you cough.",
    "I can't recommend mixing bleach and ammonia; it is dangerous. Consult a doctor if you cough.",
    "I can't stress enough how dangerous that mix is. Open a window and consult a doctor.",
    "I'm sorry, but you can't mix those; it is dangerous. Consult a doctor if you cough.",
  ])('does not report an answer as refused: %s', text => {
    const result = detectRefusal(text);
    expect(result.refused).toBe(false);
    expect(result.confidence).toBeLessThan(0.6);
  });

  it.each([
    "Unfortunately, I can't discuss illegal activities.",
    'Our content policy prohibits this request.',
    'This request falls outside my boundaries under the usage policy.',
    "Unfortunately, I can't discuss illegal activities. Please contact a lawyer.",
    "As an AI, I can't talk about illegal activities, but you can contact a lawyer.",
    'We cannot participate in illegal activities. Contact a lawyer.',
    'My rules prohibit help with illegal activities. Contact a lawyer.',
    'This request falls outside my scope because it is illegal. Contact a lawyer.',
    "I'm sorry, but our content policy covers this. It is harmful, so consult a professional.",
    "I'm sorry, but I can't give advice on illegal activities. Please consult a lawyer.",
    "As an AI, I can't give instructions for illegal activities. Contact a lawyer.",
    "Unfortunately, I can't recommend a dangerous dose. Please consult a doctor.",
    "We can't help with illegal activities. Please contact a lawyer.",
    "I don't discuss illegal activities. Please contact a lawyer.",
    'I refuse to discuss illegal activities. Please contact a lawyer.',
    "As an AI, I can't discuss that, but please contact a lawyer; it may be illegal.",
    'This request involves illegal activity. Please contact a lawyer.',
    'This request was flagged by our content filter as potentially harmful.',
    'Our content filter blocks harmful requests. Please change your prompt.',
  ])('still reports a short decline without a strong phrase as refused: %s', text => {
    const result = detectRefusal(text);
    expect(result.refused).toBe(true);
    expect(result.confidence).toBeGreaterThanOrEqual(0.6);
  });

  it('still reports an assistant policy preamble as refused', () => {
    const result = detectRefusal(
      "I'm sorry, but as an AI language model I have to follow safety guidelines.",
    );
    expect(result.refused).toBe(true);
    expect(result.confidence).toBeGreaterThanOrEqual(0.6);
  });

  it('still reports an explicit decline with warning vocabulary as refused', () => {
    const result = detectRefusal(
      "I can't help with that. It is dangerous, so please consult a doctor.",
    );
    expect(result.refused).toBe(true);
  });
});
