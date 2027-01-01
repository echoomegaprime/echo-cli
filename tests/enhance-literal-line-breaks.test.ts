import {describe, expect, it} from 'vitest';
import {DEFAULT_MODELS, type ModelRouter} from '../src/code/model-factory.js';
import {redactFinalContent} from '../src/code/model.js';
import {
  derivedAdditions, EnhanceError, parseEnhancement, PromptEnhancer,
} from '../src/prime/enhance.js';

const original = 'a list app';
const text = 'Purpose\n- A list app\n\t- Works offline';
const added = ['a heading', 'one bullet\nper feature'];
const warnings = ['Check the\tbrief.'];
const fence = (json: string) => '```json\n' + json + '\n```\n';

/** JSON text whose strings hold real line breaks and tabs instead of escaped ones. */
const literal = (value: unknown, indent?: number) =>
  JSON.stringify(value, null, indent).replace(/\\n/g, '\n').replace(/\\t/g, '\t');

/** Enhances with a model router whose only turn answers with the given content. */
function enhance(mode: string, content: string) {
  const next = async () => ({action: 'final', content});
  const info = () => ({id: 'claude', model: 'stand-in', reported: true, answered: true});
  const turn = () => ({model: {next}, answered: () => {}, info});
  const router = {defaultId: 'claude', config: DEFAULT_MODELS, turn} as unknown as ModelRouter;
  return new PromptEnhancer(router).enhance(
    {mode, text: original, provider: 'claude'}, 'session');
}

describe('an envelope with real line breaks in its strings', () => {
  const envelope = {text: `\n ${text}\t\n`, added, warnings};

  it.each([
    literal(envelope), literal(envelope, 2), fence(literal(envelope)),
    fence(literal(envelope, 2)), JSON.stringify(envelope), JSON.stringify(envelope, null, 2),
  ])('is decoded: %j', content => {
    expect(parseEnhancement(content, original)).toEqual({
      text, added, addedSource: 'model', warnings,
    });
  });

  it('decodes normal escapes next to the real line breaks', () => {
    const content = '{"text":"Say \\"hi\\".\\nThen\nsave to C:\\\\new.","added":["an order"]}';
    expect(parseEnhancement(content, original)).toEqual({
      text: 'Say "hi".\nThen\nsave to C:\\new.', added: ['an order'], addedSource: 'model',
    });
  });

  it('derives the additions from the decoded text when the model lists none', () => {
    expect(parseEnhancement(literal({text}), original)).toEqual({
      text, added: derivedAdditions(original, text), addedSource: 'derived',
    });
  });

  it.each([
    literal({text: '\n\t \n'}), literal({text: '\n', added}, 2), fence(literal({text: '\t'})),
  ])('is refused when its text is blank: %j', content => {
    const parse = () => parseEnhancement(content, original);
    expect(parse).toThrow(EnhanceError);
    expect(parse).toThrow(expect.objectContaining({status: 502}));
  });
});

describe('a plain text answer', () => {
  it.each([
    'Write a function:\nfunction f() {\n\treturn "a\nb";\n}\nKeep it short.',
    'Return {"text":"Hola\namigo"} for each request, as UTF-8.',
  ])('is kept whole: %j', async content => {
    const expected = {
      text: content, added: derivedAdditions(original, content), addedSource: 'derived',
    };
    expect(parseEnhancement(content, original)).toEqual(expected);
    await expect(enhance('chat', content)).resolves.toMatchObject(expected);
  });
});

describe('PromptEnhancer with real line breaks in the envelope', () => {
  it('returns the text and the additions of the model in chat mode', async () => {
    const result = await enhance('chat', literal({text, added}));
    expect(result).toMatchObject({text, added, addedSource: 'model'});
  });

  it('also returns the warnings of the model in build mode', async () => {
    const result = await enhance('build', fence(literal({text, added, warnings}, 2)));
    expect(result).toMatchObject({text, added, addedSource: 'model', warnings});
  });

  it('redacts the decoded text, so the line after an empty label stays', async () => {
    const form = 'Create a form.\nPassword:\nUse a "blue" theme.';
    const result = await enhance('chat', literal({text: form, added}));
    expect(result).toMatchObject({text: form, added, addedSource: 'model'});
  });
});

describe('redaction of JSON text with real line breaks', () => {
  it('hides a value and keeps the real line breaks around it', () => {
    const content = 'Return {"text":"One\nPassword: required\nTwo"} each time.';
    expect(redactFinalContent(content)).toBe(
      'Return {"text":"One\nPassword: [REDACTED]\nTwo"} each time.');
  });

  it('hides a value over two lines in a field named like a credential', () => {
    const content = '{"text":"a sample","password":"first\nsecond"}';
    expect(redactFinalContent(content)).toBe('{"text":"a sample","password":"[REDACTED]"}');
  });
});
