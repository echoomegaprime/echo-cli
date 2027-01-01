import {describe, expect, it} from 'vitest';
import {derivedAdditions, parseEnhancement} from '../src/prime/enhance.js';

describe('derived additions keep numbers whole', () => {
  it.each([
    ['a cat', 'a cat, 3.5 second shot, f/1.8 lens', ['3.5 second shot', 'f/1.8 lens']],
    ['a crowd', 'a crowd, 10,000 extras, 1,250,000 lights, dawn light',
      ['10,000 extras', '1,250,000 lights', 'dawn light']],
    ['a song', 'a song, 1,250.75 hertz tone.', ['1,250.75 hertz tone']],
  ])('for %j and %j lists %j', (original, enhanced, added) => {
    expect(derivedAdditions(original, enhanced)).toEqual(added);
  });

  it.each([
    ['a full stop after a number', 'lens at 3.5. Dawn light', ['lens at 3.5', 'Dawn light']],
    ['a full stop at the very end', 'take 10.', ['take 10']],
    ['a comma without a space', 'dawn light,fog', ['dawn light', 'fog']],
    ['a comma between a number and a word', 'take 10,night', ['take 10', 'night']],
    ['a comma between a word and a number', 'fog,100 lamps', ['fog', '100 lamps']],
    ['a comma before two digits', 'take 10,20 lamps', ['take 10', '20 lamps']],
    ['a comma before four digits', 'take 10,2500 lamps', ['take 10', '2500 lamps']],
    ['repeated marks', 'fog... rain,, haze', ['fog', 'rain', 'haze']],
    ['the other separators', 'soft; low\nwarm [slow pace] grain - haze – mist — dusk',
      ['soft', 'low', 'warm', 'slow pace', 'grain', 'haze', 'mist', 'dusk']],
  ])('still splits at %s', (_name, enhanced, added) => {
    expect(derivedAdditions('a cat', enhanced)).toEqual(added);
  });

  it('leaves out a phrase with a number that the original already has', () => {
    const original = 'a cat, 3.5 second shot, 10,000 extras';
    expect(derivedAdditions(original, `${original}, f/1.8 lens`)).toEqual(['f/1.8 lens']);
  });

  it('drops repeats, stops at 12 phrases and cuts at 120 characters', () => {
    const shots = Array.from({length: 14}, (_, i) => `${i + 1}.5 second shot`);
    const enhanced = ['a cat', shots[0], '1.5 Second Shot', ...shots].join(', ');
    expect(derivedAdditions('a cat', enhanced)).toEqual(shots.slice(0, 12));
    const long = `f/1.8 ${'x'.repeat(200)}`;
    expect(derivedAdditions('a cat', long)).toEqual([long.slice(0, 120)]);
  });
});

describe('parseEnhancement additions with numbers', () => {
  const text = 'a cat, 3.5 second shot, f/1.8 lens';

  it('derives whole numbers when the model gives no list', () => {
    const added = ['3.5 second shot', 'f/1.8 lens'];
    const expected = {text, added, addedSource: 'derived'};
    expect(parseEnhancement(text, 'a cat')).toEqual(expected);
    expect(parseEnhancement(JSON.stringify({text}), 'a cat')).toEqual(expected);
  });

  it('keeps the list of the model as it is', () => {
    const answer = {text, added: ['5 second shot', 'lens, 10,000 extras']};
    expect(parseEnhancement(JSON.stringify(answer), 'a cat')).toEqual({
      ...answer, addedSource: 'model',
    });
  });
});
