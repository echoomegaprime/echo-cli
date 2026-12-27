import {describe, expect, it, vi} from 'vitest';
import {DEFAULT_MODELS, type ModelRouter} from '../src/code/model-factory.js';
import {EnhanceError, parseEnhancement, PromptEnhancer} from '../src/prime/enhance.js';

const fence = (json: string) => '```json\n' + json + '\n```\n';
const blankAnswers = ['', ' \n\t '].flatMap(text => {
  const json = JSON.stringify({text, added: ['golden hour']});
  return [json, JSON.stringify({text}, null, 2), fence(json)];
});

/** A model router whose only turn answers with the given content. */
function setup(content: string) {
  const next = vi.fn(async () => ({action: 'final', content}));
  const info = () => ({id: 'claude', model: 'stand-in', reported: true, answered: true});
  const turn = vi.fn(() => ({model: {next}, answered: () => {}, info}));
  const router = {defaultId: 'claude', config: DEFAULT_MODELS, turn} as unknown as ModelRouter;
  return {next, turn, enhancer: new PromptEnhancer(router)};
}

describe('empty improved prompt in the JSON envelope', () => {
  it.each(blankAnswers)('parseEnhancement refuses %j with a 502', content => {
    const parse = () => parseEnhancement(content, 'a red fox');
    expect(parse).toThrow(EnhanceError);
    expect(parse).toThrow(expect.objectContaining({
      status: 502, message: expect.stringMatching(/empty enhancement/i),
    }));
  });

  describe.each(['image', 'build'])('in %s mode', mode => {
    it.each(blankAnswers)('enhance rejects %j after one provider call', async content => {
      const s = setup(content);
      const promise = s.enhancer.enhance({mode, text: 'a red fox', provider: 'claude'}, 'session-a');
      await expect(promise).rejects.toBeInstanceOf(EnhanceError);
      await expect(promise).rejects.toMatchObject({status: 502});
      expect(s.turn).toHaveBeenCalledTimes(1);
      expect(s.next).toHaveBeenCalledTimes(1);
    });
  });

  it('still returns the trimmed text and the additions of a filled envelope', () => {
    const json = JSON.stringify({text: '  a red fox, golden hour \n', added: ['golden hour']});
    for (const content of [json, fence(json)]) {
      expect(parseEnhancement(content, 'a red fox')).toEqual({
        text: 'a red fox, golden hour', added: ['golden hour'], addedSource: 'model',
      });
    }
  });

  it.each([
    'Write a parser that accepts {"text":""} as input and reports the blank field.',
    'Explain this answer:\n```json\n{"text":" "}\n```\nand say why it is empty.',
  ])('keeps a plain text answer that only mentions the object: %j', content => {
    expect(parseEnhancement(content, 'write a parser')).toMatchObject({
      text: content, addedSource: 'derived',
    });
  });
});
