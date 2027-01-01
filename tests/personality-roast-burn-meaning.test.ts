import { describe, expect, it } from 'vitest';
import { PersonalityForge, scorePersonalities } from '../src/prime/personality.js';
import type { Turn } from '../src/prime/personality.js';

const user = (...contents: string[]): Turn[] =>
  contents.map(content => ({ role: 'user', content }));
const first = (prompt: string, history: Turn[] = []) =>
  scorePersonalities(prompt, history).ranked[0].id;

const ordinary = [
  'How long should I roast a chicken in the oven?',
  'How do I roast potatoes until they are crispy?',
  'Which medium roast coffee is best for espresso?',
  'How long should I roast my potatoes?',
  'How do you roast a cauliflower?',
  'Can you roast a whole chicken?',
  'Is a dark roast stronger than a light roast?',
  'Roast chicken recipe',
  'How do I treat a burn on my hand?',
  'Does a burn from hot oil need a doctor?',
  'How many calories does running burn?',
  'Give me a burn treatment guide',
];
const invited = [
  'Roast me',
  'Roast my commit message lol',
  'Roast my cooking',
  'Roast my chicken recipe',
  'Can you roast my code?',
  'Can you roast JavaScript developers?',
  'I want you to roast this function',
  'How do I roast my brother at his wedding?',
  'Give me your best roast',
  'Do a roast of my boss',
  'Give me a sick burn for my brother.',
  'Give me a good burn for my brother',
  'Tell me a joke about roast chicken',
];

describe('roast and burn count for Bree only when a joke is asked for', () => {
  it.each(ordinary)('ranks Echo Prime first: %s', text => {
    expect(first(text)).toBe('echo');
  });

  it.each(invited)('ranks Bree first: %s', text => {
    expect(first(text)).toBe('bree');
  });

  it.each(ordinary)('does not carry forward from earlier messages: %s', text => {
    expect(first('and now?', user(text, text))).toBe('echo');
  });

  it('ignores two different cooking questions in the history', () => {
    expect(first('and now?', user(ordinary[0], ordinary[1]))).toBe('echo');
  });

  it('still carries a joking conversation forward', () => {
    const history = user('tell me a joke about my GPU', 'roast my commit message');
    expect(first('and now?', history)).toBe('bree');
    expect(first('and now?')).toBe('echo');
  });

  it('keeps the intent, tone and cues of an invited roast', () => {
    const { ranked, intent, tone } = scorePersonalities('Roast my commit message lol');
    expect(ranked[0].cues).toContain('roast');
    expect({ intent, tone }).toEqual({ intent: 'creative', tone: 'playful' });
  });

  it.each([ordinary[0], 'How do I treat a burn on my hand?'])('selects echo for: %s', async text => {
    const pick = await new PersonalityForge().select({ prompt: text });
    expect(pick).toMatchObject({ id: 'echo', pinned: false });
  });
});
