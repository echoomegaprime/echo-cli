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
  'Can I season the chicken tonight and roast it tomorrow?',
  'Do I peel the carrots and then roast them?',
  'I have two chickens. Can you roast them together?',
  'Can we hang the partridge and roast it on Sunday?',
  'How long should I roast my porchetta?',
  'I want to roast my porchetta slowly',
  'Can you roast chickpeas in an air fryer?',
  'Can you roast marshmallows over a gas stove?',
  'Can you roast two chickens at once?',
  'Can you roast salsify?',
  'Can you roast coffee for my team?',
  'Can you roast me a chicken?',
  'How do I make the pot roast my mum makes?',
  'Any roast ideas for dinner?',
  'Can dry ice give me a burn?',
  'Did the stove give him a burn?',
  'Will squats give me a good burn?',
  'Give me a good burn for my abs',
  'Is it better to braise a rabbit or roast it?',
  'Rub the joint with oil and salt, then roast it until golden. What wine goes with it?',
  'I caught a squirrel. Can you roast it?',
  'Roast Pheasant recipe',
  'Roast Ptarmigan recipe',
  'Roast Rabbit with mustard',
  'How do I roast my cooking apples?',
  'How long should I roast these baking potatoes?',
  'How do I make a roast for my brother?',
  'How long should I cook a roast of this size?',
  'Come up with a roast for Sunday',
  'Roast dinners near me',
  'Can you roast streaky bacon?',
  'Can you roast avocado?',
  'Can you roast quinoa?',
  'Can you roast spinach?',
  'Can you roast eggs?',
  'Can you roast sweetcorn?',
  'Can you roast an apple?',
  'Can you roast prime rib?',
  'Can you roast pepitas?',
  'Can you roast your own pepitas?',
  'Can you roast my coffee beans?',
  'Roast my chicken thighs',
  'Is the leftover roast my wife made still safe to eat?',
  'Is this roast my mom made still good?',
  'Tell me a good roast for cold brew',
  'Give me a good burn for my triceps',
  'Tell me a good burn for my shoulders',
  'What is a good burn for my chest?',
  'What is a burn?',
  "I'm cooking a roast for my friends. How long should it go in the oven?",
  "I'm cooking a roast for my boyfriend tonight, what sides go with it?",
  'I need a roast for my friends. How long should it go in the oven?',
  'Can I reheat this roast for my kids?',
  'Can you roast the bread?',
  'Can you roast curry leaves?',
  'Can you roast pizza dough?',
  'Roast gnocchi with pesto',
  'Can you roast brown rice?',
  'Can you roast cooked pasta?',
  'Can you roast olives?',
  'Can you roast tonight?',
  'How would you roast a chicken?',
  'How would you roast gnocchi?',
  'Give me a good burn for my team workout',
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
  'Feel free to roast my code',
  'Want to roast my code?',
  'Feel free to roast my sofa',
  'Roast the hell out of my code',
  'Roast me for burning dinner',
  'Roast Elon Musk',
  'Here is my poem. Roast it',
  'I wrote this song, roast it',
  'Give me a burn for my brother',
  'Write a birthday roast for my dad',
  'Come up with a roast for my brother',
  'Do a roast of Elon Musk',
  'Do a roast of Kevin Bacon',
  'Can you make a roast for my brother?',
  'I need a roast for the wedding of my brother, so write a funny roast',
  "I need a roast for my best friend's wedding",
  'roast elon musk',
  'can you roast elon musk',
  'Roast the Lakers',
  'Roast Tim Cook',
  'Roast Kevin Bacon',
  'roast kevin bacon',
  'Roast my cooking skills',
  'Look at my haircut and roast it',
  'Tell me a good burn for my brother',
  'Come up with a good burn for my brother',
  "What's a good burn for my brother?",
  'Give me a sick burn to get back at my brother',
  'Tell me a good roast',
  'Do a roast about Elon Musk',
  'Write a roast about my coffee addiction',
  'Roast my coffee order',
  'Roast my coffee addiction',
  'Roast my fish tank',
  'Roast my 10 minute presentation',
  'Roast my taste in coffee',
  'Roast my brother who made fun of me',
  'I wrote a haiku, roast it',
  'I wrote a haiku about coffee, roast it',
  'Look at these shoes and roast them',
  'Can you roast Trump?',
  'can you roast the lakers',
  'can you roast kevin bacon',
  'Can you roast someone for me?',
  'How would you roast Elon Musk?',
  'How would you roast my car?',
  'can you roast linux?',
  'can you roast golang?',
  'can you roast nickelback?',
  'can you roast dark mode?',
  'can you roast steph curry?',
  'can you roast olive garden?',
  'Roast my pizza',
  'I love cooking and need a roast for my brother',
  'Give me a sick burn for my fat brother',
  "Give me a sick burn for my sister's big feet",
  'Give me a good burn for my fat brother',
  "What's a good burn for my sister's big feet?",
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

  it('does not rank Bree first for a dish next to a cue of another profile', () => {
    expect(first('Roast brisket temperature')).not.toBe('bree');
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
