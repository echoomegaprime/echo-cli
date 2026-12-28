import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Workspace, redact } from '../src/code/workspace.js';

// Synthetic values, put together here so that no complete credential shape is in the source.
const live = 'sk_' + 'live_';
const test = 'sk_' + 'test_';
const slack = (letter: string) => 'xox' + letter + '-';
const stripeKey = live + 'a1'.repeat(8);
const slackToken = slack('b') + '1'.repeat(10) + '-' + 'c'.repeat(12);
const credentials = [
  ['a live Stripe key', stripeKey],
  ['a test Stripe key', test + 'B2'.repeat(12)],
  ...[...'abopsr'].map(letter => [`a Slack ${letter} token`, slack(letter) + 'd4-e5-f6-g']),
];
const ordinary = [
  `Stripe keys begin with ${live} and are longer.`,
  `Slack tokens begin with ${slack('b')} and are longer.`,
  `const ${test}mode_enabled = true;`,
  `const ta${test}configurationloader = true;`,
  `The value ${live}${'a'.repeat(15)} is too short.`,
  `The value ${slack('b')}${'1'.repeat(9)} is too short.`,
];

describe('redact Stripe keys and Slack tokens', () => {
  describe.each(credentials)('%s', (_name, credential) => {
    it.each([
      ['a plain sentence', 'Use ', ' for the release.'],
      ['a variable', 'SERVICE_VALUE=', '\nNEXT=1'],
      ['a JSON string after an escaped line break', '{"log":"first\\n', '\\nlast"}'],
    ])('is replaced alone in %s', (_place, before, after) => {
      const output = redact(before + credential + after);
      expect(output).toBe(`${before}[REDACTED]${after}`);
      expect(redact(output)).toBe(output);
    });
  });

  it('replaces every credential in a text', () => {
    const output = redact(`${stripeKey} ${slackToken}\n${slackToken}, ${stripeKey}`);
    expect(output).toBe('[REDACTED] [REDACTED]\n[REDACTED], [REDACTED]');
    expect(redact(output)).toBe(output);
  });

  it.each([
    'sk-' + 'x'.repeat(16),
    'ghp_' + 'd'.repeat(36),
  ])('still replaces the shapes known before', credential => {
    expect(redact(`before ${credential} after`)).toBe('before [REDACTED] after');
  });

  it.each(ordinary)('keeps ordinary text: %s', text => {
    expect(redact(text)).toBe(text);
  });
});

describe('Workspace with Stripe keys and Slack tokens', () => {
  let root: string;
  let workspace: Workspace;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-redact-stripe-slack-'));
    workspace = new Workspace(root);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe.each([
    ['STRIPE_SECRET_KEY', stripeKey],
    ['SLACK_BOT_TOKEN', slackToken],
  ])('%s', (name, credential) => {
    beforeEach(() => {
      writeFileSync(join(root, 'settings.txt'), `first\n${name}=${credential}\nlast\n`);
    });

    it('reads the file with only the credential replaced', () => {
      expect(workspace.read('settings.txt')).toBe(`first\n${name}=[REDACTED]\nlast\n`);
    });

    it('finds the line by its name without returning the credential', () => {
      expect(workspace.search(name)).toEqual([
        { path: 'settings.txt', line: 2, text: `${name}=[REDACTED]` },
      ]);
      expect(workspace.search(credential)).toEqual([]);
    });

    it('refuses an edit when the new or the existing content has the credential', () => {
      expect(() => workspace.propose('new.txt', `${name}=${credential}\n`))
        .toThrow('Potential secret');
      expect(() => workspace.propose('settings.txt', 'first\nlast\n'))
        .toThrow('Potential secret');
    });
  });

  it.each(ordinary)('accepts an edit with ordinary text: %s', text => {
    expect(workspace.propose('notes.txt', text).after).toBe(text);
  });
});
