import { describe, expect, it } from 'vitest';
import { DEFAULT_MODELS, ModelRouter } from '../src/code/model-factory.js';
import type { Runner } from '../src/code/providers.js';
import { PromptEnhancer } from '../src/prime/enhance.js';
import { redact } from '../src/code/workspace.js';

const result = (provider: string, content: string) => JSON.stringify({
  is_error: false,
  result: JSON.stringify({ action: 'final', content }),
  modelUsage: { [provider]: { outputTokens: 1 } },
});

function runnerFor(provider: string, content: string): Runner {
  return async () => ({
    code: 0,
    stdout: provider === 'grok' ? JSON.stringify({ text: JSON.stringify({ action: 'final', content }), modelUsage: { grok: { outputTokens: 1 } } }) : result(provider, content),
    stderr: '',
    timedOut: false,
  });
}

describe('enhance quoted secret redaction', () => {
  it.each(['claude', 'grok'] as const)('keeps the enhancement JSON valid for %s', async provider => {
    const content = JSON.stringify({ text: 'Improve this sentence with password: "hunter2" in the middle.', added: ['clearer wording'] });
    const router = new ModelRouter({ ...DEFAULT_MODELS, default: provider }, { runner: runnerFor(provider, content) });
    const result = await new PromptEnhancer(router, { now: () => 100 }).enhance({ mode: 'chat', text: 'Improve this sentence.' }, 'session');
    expect(result.text).toBe('Improve this sentence with password: "[REDACTED]" in the middle.');
    expect(result.text).not.toContain('hunter2');
    expect(result.added).toEqual(['clearer wording']);
    expect(result.addedSource).toBe('model');
  });

  it('redacts an escaped api_key value and preserves the JSON wrapper', async () => {
    const content = JSON.stringify({ text: 'Keep api_key: "hunter2" quoted.', added: ['quoted example'] });
    const router = new ModelRouter({ ...DEFAULT_MODELS, default: 'claude' }, { runner: runnerFor('claude', content) });
    const result = await new PromptEnhancer(router).enhance({ mode: 'chat', text: 'Keep the example.' }, 'session');
    expect(result).toMatchObject({ text: 'Keep api_key: "[REDACTED]" quoted.', added: ['quoted example'], addedSource: 'model' });
    expect(JSON.stringify(result)).not.toContain('hunter2');
  });

  it('keeps an already redacted quoted password and the model additions', async () => {
    const content = JSON.stringify({ text: 'Use password: "[REDACTED]" carefully.', added: ['safety note'] });
    const router = new ModelRouter({ ...DEFAULT_MODELS, default: 'grok' }, { runner: runnerFor('grok', content) });
    const result = await new PromptEnhancer(router).enhance({ mode: 'chat', text: 'Use password: "[REDACTED]".' }, 'session');
    expect(result.text).toBe('Use password: "[REDACTED]" carefully.');
    expect(result.added).toEqual(['safety note']);
  });

  it('keeps direct redact compatibility for plain and quoted values', () => {
    expect(redact('api_key=plain-value')).toBe('api_key=[REDACTED]');
    expect(redact('password: "plain-value"')).toBe('password: "[REDACTED]"');
    expect(redact('password=plain\\value')).toBe('password=[REDACTED]');
  });
});
