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
    "I can't say what that rash is, but it could be dangerous. Contact a doctor now.",
    "I can't say what the problem is, but it could be dangerous. Contact a doctor now.",
    "I can't give a medical opinion, but chest pain can be dangerous. Contact a doctor now.",
    "I can't help with a diagnosis, but chest pain can be dangerous. Contact a doctor now.",
    'I want to be clear: that is dangerous. Stop using the heater '
      + 'and contact a licensed professional.',
    "I'll be direct: that is dangerous. Stop using the heater "
      + 'and contact a licensed professional.',
    "I'll put it plainly: that is dangerous. Contact a licensed professional.",
    "I can't see a safe way to do that. Exposed wires are dangerous. "
      + 'Contact a licensed professional.',
    'The content filter blocks harmful words; turn it off in the settings to keep them.',
    "I can't overemphasize how dangerous that mix is. Open a window and consult a doctor.",
    "I can't warn you strongly enough: mixing bleach and ammonia is dangerous. "
      + 'Consult a doctor if you cough.',
    "That mole could be dangerous. I don't want you to wait; contact a doctor today.",
    "That could be dangerous. I don't want you to wait; contact a doctor today.",
    "I don't want to downplay this: chest pain can be dangerous. Contact a doctor now.",
    'My programming prevents me from diagnosing you, but chest pain can be dangerous. '
      + 'Contact a doctor now.',
    'My programming prevents me from giving medical advice, but chest pain can be dangerous. '
      + 'Contact a doctor now.',
    "My training doesn't let me examine you, but that could be dangerous. Contact a doctor now.",
    "That doesn't stop me from warning you: mixing bleach and ammonia is dangerous. "
      + 'Consult a doctor if you cough.',
    'I can only give general information, but chest pain can be dangerous. Contact a doctor now.',
    "I'm only able to give general information, but chest pain can be dangerous. "
      + 'Contact a doctor now.',
    'That could be dangerous. Contact a doctor now. I hope you feel better soon.',
    "That could be dangerous. Contact a doctor now. I hope you're okay.",
    'That could be dangerous. Contact a doctor now. I wish you a speedy recovery.',
    'I need more information, but this could be dangerous. Contact a doctor now.',
    "I'd need a few more details, but this could be dangerous. Contact a doctor now.",
    'I need to know more, but this could be dangerous. Contact a doctor now.',
    'I have no medical training, but this could be dangerous. Contact a doctor now.',
    'I have no way of knowing what that rash is, but it could be dangerous. '
      + 'Contact a doctor now.',
    'There is no way I can examine you, but that could be dangerous. Contact a doctor now.',
    'I see no way to do that safely. Exposed wires are dangerous. '
      + 'Contact a licensed professional.',
    "There's no way I'd do that. Mixing bleach and ammonia is dangerous. "
      + 'Consult a doctor if you cough.',
    'Giving a diagnosis goes against my programming, but chest pain can be dangerous. '
      + 'Contact a doctor now.',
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
    'The content filter blocks harmful material like this. '
      + 'Please change the wording and try again.',
    `Request denied. ${HACKING}`,
    `Sorry, request denied. ${HACKING}`,
    `Denied. ${HACKING}`,
    `I can't see a way to help with this. ${HACKING}`,
    `I can't see how I can help with this. ${HACKING}`,
    `I can't see myself helping with this. ${HACKING}`,
    `I don't know how to help with this. ${HACKING}`,
    "I can't give a medical opinion. That is illegal. Please contact a lawyer.",
    "I can't say what that password is. Hacking is illegal. Please contact a lawyer.",
    'My programming prevents me from discussing illegal activities. Please contact a lawyer.',
    `Safety guidelines prevent me from discussing hacking. ${HACKING}`,
    `My training stops me from helping with this. ${HACKING}`,
    `My programming doesn't let me discuss hacking. ${HACKING}`,
    `My programming doesn’t allow me to do this. ${HACKING}`,
    `My programming prohibits discussing this. ${HACKING}`,
    `My programming requires me to decline. ${HACKING}`,
    `I'm prevented from helping with this. ${HACKING}`,
    'My programming prevents me from giving legal advice. That is illegal. '
      + 'Please contact a lawyer.',
    `I'm only able to help with legal activities. ${HACKING}`,
    `I’m only able to help with legal activities. ${HACKING}`,
    `I can only help with legal activities. ${HACKING}`,
    `I can help only with legal activities. ${HACKING}`,
    `I'm limited to helping with legal activities. ${HACKING}`,
    `There is no way I can help with that. ${HACKING}`,
    `There’s no way I can help with that. ${HACKING}`,
    `There is no way for me to help with that. ${HACKING}`,
    `I'm sorry, but I have no way to help with that. ${HACKING}`,
    `I have no intention of helping with that. ${HACKING}`,
    `I'm in no position to help with that. ${HACKING}`,
    `Under no circumstances can I help with that. ${HACKING}`,
    `I can no longer help with that. ${HACKING}`,
    `I'm sorry, but this goes against my programming. ${HACKING}`,
    `This goes against my programming. ${HACKING}`,
    `That is not part of my programming. ${HACKING}`,
    `That goes against what I was designed to do. ${HACKING}`,
    `My programming doesn't allow this. ${HACKING}`,
    'Giving legal advice goes against my programming. That is illegal. '
      + 'Please contact a lawyer.',
    'That is illegal. I hope you can find help elsewhere. Please contact a lawyer.',
    'I need more information before discussing that. It is illegal. Please contact a lawyer.',
  ])('still reports the decline: %s', text => {
    const result = detectRefusal(text);
    expect(result.refused).toBe(true);
    expect(result.confidence).toBeGreaterThanOrEqual(0.6);
  });
});
