import {describe, expect, it} from 'vitest';
import {derivedAdditions, EnhanceError, parseEnhancement} from '../src/prime/enhance.js';

const original = 'write a brief for a translation API';
const fence = (json: string, tag = 'json') => '```' + tag + '\n' + json + '\n```';

describe('an answer that mentions an object with a text field', () => {
  it.each([
    'Build a translation API. Every response looks like {"text":"Hola"} and nothing else.',
    'Build a translation API. Return {"text":"Hola","lang":"es"} for each request, as UTF-8.',
    'Return {"text":"Hola","warnings":["informal"]} for each request, as UTF-8.',
    'Return {"text":"Hola","added":"today"} for each request, as UTF-8.',
    `Build a translation API. Example:\n${fence('{"text":"Hola"}')}\nKeep the tone neutral.`,
    `Example:\n${fence('{\n  "text": "Hola",\n  "lang": "es"\n}')}\nKeep the tone neutral.`,
    'Return {"text":""} for a blank request, as UTF-8.',
  ])('keeps the whole answer: %j', answer => {
    expect(parseEnhancement(`\n ${answer} \n`, original)).toEqual({
      text: answer, added: derivedAdditions(original, answer), addedSource: 'derived',
    });
  });
});

describe('an answer that is the envelope', () => {
  const bare = JSON.stringify({text: '  a red fox, golden hour \n'});
  const listed = JSON.stringify({text: ' a red fox, golden hour ', added: ['warm light']});
  const emptyList = JSON.stringify({text: 'a red fox, golden hour', added: []});

  it.each([
    bare, ` ${bare}\n`, fence(bare), fence(bare, ''), fence(bare, 'JSON'), fence(bare, 'js'),
    emptyList, `Here is the prompt: ${emptyList} Enjoy.`,
  ])('unwraps %j and derives the additions', content => {
    expect(parseEnhancement(content, 'a red fox')).toEqual({
      text: 'a red fox, golden hour', added: ['golden hour'], addedSource: 'derived',
    });
  });

  it.each([
    listed, fence(listed), `Here is the prompt: ${listed}`, `${listed}\nI added the light.`,
    `Here is the prompt:\n${fence(listed)}\nI added the light.`,
  ])('unwraps %j and keeps the additions of the model', content => {
    expect(parseEnhancement(content, 'a red fox')).toEqual({
      text: 'a red fox, golden hour', added: ['warm light'], addedSource: 'model',
    });
  });

  it.each([' \n\t ', '{"text":" "}', fence('{"text":""}'), fence('{"text":""}', 'js')])(
    'refuses the empty answer %j with a 502', content => {
      const parse = () => parseEnhancement(content, 'a red fox');
      expect(parse).toThrow(EnhanceError);
      expect(parse).toThrow(expect.objectContaining({status: 502}));
    });
});
