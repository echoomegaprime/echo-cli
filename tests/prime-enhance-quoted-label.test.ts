import { describe, expect, it } from 'vitest';
import { DEFAULT_MODELS, ModelRouter } from '../src/code/model-factory.js';
import type { Runner } from '../src/code/providers.js';
import { redact } from '../src/code/workspace.js';
import { PromptEnhancer } from '../src/prime/enhance.js';

type Provider = 'claude' | 'grok';
const providers: Provider[] = ['claude', 'grok'];

function runnerFor(provider: Provider, content: string): Runner {
  const answer = JSON.stringify({ action: 'final', content });
  const modelUsage = { [provider]: { outputTokens: 1 } };
  const stdout = JSON.stringify(provider === 'grok'
    ? { text: answer, modelUsage }
    : { is_error: false, result: answer, modelUsage });
  return async () => ({ code: 0, stdout, stderr: '', timedOut: false });
}

function enhance(provider: Provider, content: string) {
  const router = new ModelRouter(
    { ...DEFAULT_MODELS, default: provider }, { runner: runnerFor(provider, content) });
  return new PromptEnhancer(router).enhance(
    { mode: 'chat', text: 'Why is "password: hunter2" weak?', provider }, 'session');
}

const phrases = [
  ['password: hunter2', 'password: [REDACTED]'],
  ['api_key=hunter2', 'api_key=[REDACTED]'],
  ['Authorization: Bearer hunter2', 'Authorization: [REDACTED]'],
  ['password: [REDACTED]', 'password: [REDACTED]'],
  ['api_key=[REDACTED]', 'api_key=[REDACTED]'],
  ['Authorization: Bearer [REDACTED]', 'Authorization: [REDACTED]'],
  // The value itself ends with a backslash, which JSON doubles before the escaped quote.
  ['password=hunter2\\', 'password=[REDACTED]'],
];
const cases = providers.flatMap(provider =>
  phrases.map(([phrase, clean]) => ({ provider, phrase, clean })));

describe('enhance with a quoted phrase of a credential label and its value', () => {
  it.each(cases)('$provider keeps the quotes in the text: $phrase', async item => {
    const text = `Explain why "${item.phrase}" is weak, in a short list.`;
    const content = JSON.stringify({ text, added: ['a short list'] });
    const result = await enhance(item.provider, content);
    expect(result.text).toBe(`Explain why "${item.clean}" is weak, in a short list.`);
    expect(result.added).toEqual(['a short list']);
    expect(result.addedSource).toBe('model');
    expect(JSON.stringify(result)).not.toContain('hunter2');
  });

  it.each(cases)('$provider keeps the quotes in an added entry: $phrase', async item => {
    const added = [`the example "${item.phrase}"`, 'a short list'];
    const content = JSON.stringify({ text: 'Explain why it is weak.', added });
    const result = await enhance(item.provider, content);
    expect(result.text).toBe('Explain why it is weak.');
    expect(result.added).toEqual([`the example "${item.clean}"`, 'a short list']);
    expect(result.addedSource).toBe('model');
    expect(JSON.stringify(result)).not.toContain('hunter2');
  });

  it.each(providers)('returns a plain text answer of %s as the prompt', async provider => {
    const result = await enhance(provider, 'Explain why "password: hunter2" is weak, briefly.');
    expect(result.text).toBe('Explain why "password: [REDACTED]" is weak, briefly.');
    expect(result.addedSource).toBe('derived');
    expect(JSON.stringify(result)).not.toContain('hunter2');
  });
});

describe('redact and backslashes in a value without quotes', () => {
  it.each([
    ['password=plain\\value', 'password=[REDACTED]'],
    ['password=plain\\\\value', 'password=[REDACTED]'],
    ['password=plain\\', 'password=[REDACTED]'],
    ['Authorization: Bearer plain\\value', 'Authorization: [REDACTED]'],
  ])('replaces the whole value of %j', (input, expected) => {
    expect(redact(input)).toBe(expected);
  });

  it.each([
    [String.raw`{"a":"\"password: plain\""}`, String.raw`{"a":"\"password: [REDACTED]\""}`],
    [String.raw`{"a":"password: plain\\"}`, '{"a":"password: [REDACTED]"}'],
  ])('keeps the JSON valid for %s', (input, expected) => {
    expect(redact(input)).toBe(expected);
    expect(redact(expected)).toBe(expected);
    expect(() => JSON.parse(expected)).not.toThrow();
  });
});
