import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MODELS, ModelRouter } from '../src/code/model-factory.js';
import { CliModel, type Runner } from '../src/code/providers.js';
import { PromptEnhancer } from '../src/prime/enhance.js';

type Provider = 'claude' | 'grok' | 'qwen';
const providers: Provider[] = ['claude', 'grok', 'qwen'];
const added = ['a colour theme', 'a clear order'];
const [begin, end] = ['BEGIN', 'END'].map(word => `-----${word} PRIVATE KEY-----`);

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
  ['a quoted value that starts with a comma',
    'Set password: ",hunter2" now.\nThen stop.',
    'Set password: "[REDACTED]" now.\nThen stop.'],
  ['a quoted value that starts with a space',
    'Set password: " hunter2" now.\nThen stop.',
    'Set password: "[REDACTED]" now.\nThen stop.'],
  ['a private key split over quoted parts',
    `Set password = "${begin}" + "hunter2" + "${end}" now.\nThen stop.`,
    'Set password = "[REDACTED]" now.\nThen stop.'],
  ['a quoted label before a quoted value over two lines',
    'Fill "Password:" then set password = "one\nhunter2".\nThen stop.',
    'Fill "Password:" then set password = "[REDACTED]".\nThen stop.'],
  ['a quoted label between other quoted words',
    'Put "Password:" above "Email:".\nUse a "blue" theme.',
    'Put "Password:" above "Email:".\nUse a "blue" theme.'],
  ['a list of quoted labels',
    'Use labels ["Email:", "Password:"] in order.\nUse a "blue" theme.',
    'Use labels ["Email:", "Password:"] in order.\nUse a "blue" theme.'],
  ['a quoted label before a full stop',
    'Label it "Password:".\nUse a blue theme.',
    'Label it "Password:".\nUse a blue theme.'],
  ['a quoted label before a full stop and a later quoted word',
    'Label it "Password:".\nUse a "blue" theme.',
    'Label it "Password:".\nUse a "blue" theme.'],
  ['a quoted label in round brackets',
    'Add a label ("Password:")\nUse a blue theme.',
    'Add a label ("Password:")\nUse a blue theme.'],
  ['a label in single quotes and a later apostrophe',
    "Label it 'Password:'.\nDon't use 'blue'.",
    "Label it 'Password:'.\nDon't use 'blue'."],
  ['a label in Markdown code marks',
    'Add a label (`Password:`).\nUse a blue theme.',
    'Add a label (`Password:`).\nUse a blue theme.'],
  ['a single-quoted value that starts with a space',
    "Set password: ' hunter2' now.\nThen stop.",
    "Set password: '[REDACTED]' now.\nThen stop."],
  ['a single-quoted value that starts with a comma',
    "Don't set password: ',hunter2' now.\nThen stop.",
    "Don't set password: '[REDACTED]' now.\nThen stop."],
  ['a value in triple quotes',
    'Set password: """hunter2""" now.\nThen stop.',
    'Set password: """[REDACTED]""" now.\nThen stop.'],
  ['a label without a value before a sentence',
    'Create a login form.\nPassword:\nUse a blue theme.',
    'Create a login form.\nPassword:\nUse a blue theme.'],
  ['labels without values in a list of fields',
    'Password:\nEmail:\nConfirm password:\n- Use a blue theme.',
    'Password:\nEmail:\nConfirm password:\n- Use a blue theme.'],
  ['a value on the line after its label',
    'Password:\nhunter2\nThen stop.',
    'Password:\n[REDACTED]\nThen stop.'],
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

  it.each(providers)('%s: keeps quoted labels and hides values in the additions', async provider => {
    const labels = ['a label ("Password:")', 'the labels ["Email:", "Password:"]'];
    const content = JSON.stringify({
      text: 'Create a login form.', added: [...labels, 'the example password: "hunter2"'],
    });
    const result = await enhance(provider, content);
    expect(result.text).toBe('Create a login form.');
    expect(result.added).toEqual([...labels, 'the example password: "[REDACTED]"']);
    expect(result.addedSource).toBe('model');
  });

  it.each(providers)('%s: hides a private key that runs into the additions', async provider => {
    const content = JSON.stringify({ text: `Use ${begin} hunter2`, added: [`more ${end}`] });
    expect(JSON.stringify(await enhance(provider, content))).not.toContain('hunter2');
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
