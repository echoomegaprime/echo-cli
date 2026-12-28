import {describe, expect, it} from 'vitest';
import {derivedAdditions, parseEnhancement} from '../src/prime/enhance.js';

const original = 'a train at a station';
const enhanced = 'a train at a station, rain, night sky';

describe('derived additions match whole words of the original', () => {
  it.each([
    [original, enhanced, ['rain', 'night sky']],
    ['a superstar on stage', 'a superstar on stage, star', ['star']],
    ['a starfish on sand', 'a starfish on sand, star', ['star']],
    ['a bored cartoon cat', 'a bored cartoon cat, red car', ['red car']],
    ['a red carpet', 'a red carpet, red car', ['red car']],
    ['a bored car dealer', 'a bored car dealer, red car', ['red car']],
  ])('for %j and %j lists %j', (before, after, added) => {
    expect(derivedAdditions(before, after)).toEqual(added);
  });

  it.each([
    ['at the start', 'Rain over a train'],
    ['in the middle', 'a train, (RAIN!) and fog'],
    ['at the end', 'a train in the rain.'],
    ['as the whole prompt', '"rain"'],
  ])('leaves out a whole word that stands %s', (_place, before) => {
    expect(derivedAdditions(before, 'rain, *Rain*, night sky')).toEqual(['night sky']);
  });

  it('leaves out a phrase of whole words with other case and punctuation', () => {
    expect(derivedAdditions('one Red-Car, parked', 'red car, "RED CAR", fog')).toEqual(['fog']);
  });

  it('keeps the order, drops repeats and stops at 12 phrases', () => {
    const extra = Array.from({length: 14}, (_, i) => `detail ${i + 1}`);
    const after = [original, 'rain', 'Rain!', ...extra].join(', ');
    expect(derivedAdditions(original, after)).toEqual(['rain', ...extra.slice(0, 11)]);
  });
});

describe('parseEnhancement additions', () => {
  it('derives the whole-word list from a plain text answer', () => {
    expect(parseEnhancement(enhanced, original)).toEqual({
      text: enhanced, added: ['rain', 'night sky'], addedSource: 'derived',
    });
  });

  it('keeps the list of the model as it is', () => {
    const answer = {text: enhanced, added: ['train', 'weather']};
    expect(parseEnhancement(JSON.stringify(answer), original)).toEqual({
      ...answer, addedSource: 'model',
    });
  });
});
