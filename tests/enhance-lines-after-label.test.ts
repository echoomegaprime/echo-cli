import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MODELS, ModelRouter } from '../src/code/model-factory.js';
import { CliModel, type Runner } from '../src/code/providers.js';
import { PromptEnhancer } from '../src/prime/enhance.js';

type Provider = 'claude' | 'grok' | 'qwen';
const providers: Provider[] = ['claude', 'grok', 'qwen'];
const added = ['a colour theme', 'a clear order'];

afterEach(() => vi.unstubAllGlobals());

function runnerFor(provider: Provider, content: string): Runner {
  const answer = JSON.stringify({ action: 'final', content });
  const modelUsage = { [provider]: { outputTokens: 1 } };
  const stdout = JSON.stringify(provider === 'grok'
    ? { text: answer, modelUsage }
    : { is_error: false, result: answer, modelUsage });
  return async () => ({ code: 0, stdout, stderr: '', timedOut: false });
}

function enhance(provider: Provider, content: string) {
  // The local model answers over HTTP instead of through the runner.
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    done: true, message: { content: JSON.stringify({ action: 'final', content }) },
  }))));
  const router = new ModelRouter(
    { ...DEFAULT_MODELS, default: provider }, { runner: runnerFor(provider, content) });
  return new PromptEnhancer(router).enhance(
    { mode: 'chat', text: 'Improve my request.', provider }, 'session');
}

const texts = [
  ['a label and a word at the end of a line',
    'Create a login form.\nPassword: required\nUse a blue theme.',
    'Create a login form.\nPassword: [REDACTED]\nUse a blue theme.'],
  ['a value after an equals sign',
    'Connect with password=hunter2\nThen list the tables.',
    'Connect with password=[REDACTED]\nThen list the tables.'],
  ['a Windows line break',
    'Connect with password=hunter2\r\nThen list the tables.',
    'Connect with password=[REDACTED]\r\nThen list the tables.'],
  ['a backslash inside the value',
    'Sign in with password=corp\\new-login and list the tables.',
    'Sign in with password=[REDACTED] and list the tables.'],
  ['a backslash at the end of the value before a quote',
    'Explain "password=hunter2\\" first.\nThen stop.',
    'Explain "password=[REDACTED]" first.\nThen stop.'],
  ['a quoted value and a quoted word on the next line',
    'Set password: "hunter2".\nUse a "blue" theme.',
    'Set password: "[REDACTED]".\nUse a "blue" theme.'],
  ['a quoted value over two lines',
    'Set password: "corp login\nhunter2 end" now.\nThen stop.',
    'Set password: "[REDACTED]" now.\nThen stop.'],
  ['no credential label',
    'Create a form.\n\n- Use "blue".\n\t- Save to C:\\new\\temp.',
    'Create a form.\n\n- Use "blue".\n\t- Save to C:\\new\\temp.'],
];
const cases = providers.flatMap(provider =>
  texts.map(([name, text, clean]) => ({ provider, name, text, clean })));

describe('enhance keeps the lines after a credential label', () => {
  it.each(cases)('$provider: $name', async ({ provider, text, clean }) => {
    const result = await enhance(provider, JSON.stringify({ text, added }));
    expect(result.text).toBe(clean);
    expect(result.added).toEqual(added);
    expect(result.addedSource).toBe('model');
    expect(JSON.stringify(result)).not.toMatch(/hunter2|new-login/);
  });

  it.each(providers)('%s: an enhancement in a Markdown fence', async provider => {
    const text = 'Password: required\nUse a blue theme.';
    const json = JSON.stringify({ text, added }, null, 2);
    const result = await enhance(provider, '```json\n' + json + '\n```');
    expect(result.text).toBe('Password: [REDACTED]\nUse a blue theme.');
    expect(result.added).toEqual(added);
  });
});

describe('a final answer that is JSON with a text field', () => {
  it('still hides the value of a field named like a credential', async () => {
    const content = '{ "text": "a sample", "password": "hunter2 and more" }';
    const model = new CliModel('claude', { runner: runnerFor('claude', content) });
    await expect(model.next([{ role: 'user', content: 'hello' }])).resolves.toEqual({
      action: 'final', content: '{ "text": "a sample", "password": "[REDACTED]" }',
    });
  });
});
