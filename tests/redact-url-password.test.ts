import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Workspace, redact } from '../src/code/workspace.js';

// Synthetic values, put together here so that no complete address with a login is in the source.
const word = ['not', 'a', 'real', 'value'].join('-');
const login = (user: string, value: string) => `${user}:${value}@`;
const variable = '$' + '{DB_PASSWORD}';
const userWithDefault = '$' + '{DB_USER:-app}';
const sourceUser = '$' + '{process.env.DB_USER}';
const sourceVariable = '$' + '{process.env.DB_PASSWORD}';
const sourceHost = '$' + '{host}';

const addresses = [
  ['postgres', 'postgres://', 'app', 'db.internal:5432/app?sslmode=require'],
  ['mongodb+srv', 'mongodb+srv://', 'app', 'c0.example.net/app?retryWrites=true'],
  ['amqps', 'amqps://', 'guest', 'mq.internal:5671/jobs'],
  ['https', 'https://', 'admin', 'internal.example:8443/api'],
  ['redis without a user name', 'redis://', '', 'cache:6379/0'],
  ['https with an email address as user name', 'https://', 'me@example.test', 'example.net/a'],
  ['https with a user called password', 'https://', 'password', 'example.net:8443/a'],
  ['postgres with a default user name', 'postgres://', userWithDefault, 'db:5432/app'],
  ['redis with an IPv6 host', 'redis://', 'app', '[::1]:6379/0'],
  ['postgres with an apostrophe in the user name', 'postgres://', "o'brien", 'db:5432/app'],
];
const ordinary = [
  'http://localhost:3000',
  'http://localhost:3000/health',
  'ssh://git@github.com/org/repo',
  'https://me@example.com:8443/a',
  'https://example.com:8443/@scope/pkg@1.0',
  'https://example.com/a?b=c:d@e',
  'https://example.com?b=c:d@e',
  'https://example.com:8443?b=c@d',
  'http://[::1]:3000?b=c@d',
  "['http://localhost:3000','me@example.com']",
  "{'url':'http://localhost:3000','mail':'me@example.com'}",
  "{\\'url\\':\\'http://localhost:3000\\',\\'mail\\':\\'me@example.com\\'}",
  '{"url":"http://localhost:3000","mail":"me@example.com"}',
  'git@github.com:org/repo.git',
  `DATABASE_URL=postgres://${login('app', variable)}db.internal:5432/app`,
  `DATABASE_URL=postgres://${login(userWithDefault, variable)}db.internal:5432/app`,
  `REDIS_URL=redis://${login('', variable)}cache:6379/0`,
  `['postgres://${login('app', variable)}db','me@example.com']`,
  `const url = \`postgres://${login(sourceUser, sourceVariable)}${sourceHost}/app\`;`,
];

describe('redact a password in the login of an address', () => {
  describe.each(addresses)('%s', (_name, scheme, user, rest) => {
    it.each([
      ['alone', '', ''],
      ['in a settings line', 'first\nDATABASE_URL=', '\nlast\n'],
      ['in quotes', '{"url":"', '","mail":"me@example.com"}'],
      ['in a sentence', 'Use <', '> or ask me@example.com.'],
    ])('replaces only the login %s', (_place, before, after) => {
      const output = redact(before + scheme + login(user, word) + rest + after);
      expect(output).toBe(`${before}${scheme}[REDACTED]@${rest}${after}`);
      expect(redact(output)).toBe(output);
    });
  });

  it.each([
    ['only digits', '12345'],
    ['one character', 'x'],
    ['an at sign', `${word}@${word}`],
    ['an at sign first', `@${word}`],
    ['a colon', `${word}:${word}`],
    ['a number sign and a question mark', `${word}#${word}?${word}`],
    ['an apostrophe', `${word}'${word}`],
    ['an apostrophe first', `'${word}`],
    ['an apostrophe before a comma', `${word}',${word}`],
    ['an apostrophe after an at sign', `${word}@${word}'${word}`],
    ['digits and an apostrophe', `12'${word}`],
    ['digits and a comma', `2024,${word}`],
    ['digits and a number sign', `12#${word}`],
    ['digits and a question mark', `12?${word}`],
    ['digits and a backslash', `12\\${word}`],
    ['a variable and more', variable + word],
    ['a variable, a number sign and more', `${variable}#${word}`],
    ['a variable, a question mark and more', `${variable}?${word}`],
    ['a variable, a comma and more', `${variable},${word}`],
    ['a variable, a backslash and more', `${variable}\\${word}`],
    ['a variable, an at sign and more', `${variable}@${word}`],
  ])('replaces a password with %s', (_name, value) => {
    const output = redact(`postgres://${login('app', value)}db:5432/app?mail=a@b`);
    expect(output).toBe('postgres://[REDACTED]@db:5432/app?mail=a@b');
  });

  it.each([
    ['no apostrophe', word],
    ['an apostrophe escaped with a backslash', `${word}\\'${word}`],
    ['a doubled apostrophe', `${word}''${word}`],
    ['an apostrophe escaped for a shell', `${word}'\\''${word}`],
  ])('replaces only the login inside single quotes with %s', (_name, value) => {
    expect(redact(`['postgres://${login('app', value)}db','me@example.com']`))
      .toBe("['postgres://[REDACTED]@db','me@example.com']");
  });

  it('replaces a password with an apostrophe after a word with one', () => {
    expect(redact(`Don't use postgres://${login('app', `${word}'${word}`)}db/app`))
      .toBe("Don't use postgres://[REDACTED]@db/app");
  });

  it('replaces the login of every address in a text', () => {
    const address = `amqp://${login('app', word)}mq`;
    expect(redact(`${address},${address} ${address}`))
      .toBe('amqp://[REDACTED]@mq,amqp://[REDACTED]@mq amqp://[REDACTED]@mq');
  });

  it.each(ordinary)('keeps ordinary text: %s', text => {
    expect(redact(text)).toBe(text);
  });
});

describe('Workspace with a password in an address', () => {
  let root: string;
  let workspace: Workspace;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'echo-redact-url-'));
    workspace = new Workspace(root);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe.each(addresses)('%s', (_name, scheme, user, rest) => {
    const line = `SERVICE_URL=${scheme}${login(user, word)}${rest}`;
    const redacted = `SERVICE_URL=${scheme}[REDACTED]@${rest}`;

    beforeEach(() => {
      writeFileSync(join(root, 'settings.txt'), `first\n${line}\nlast\n`);
    });

    it('reads the file with only the login replaced', () => {
      expect(workspace.read('settings.txt')).toBe(`first\n${redacted}\nlast\n`);
    });

    it('finds the line by its name without returning the password', () => {
      expect(workspace.search('SERVICE_URL')).toEqual([
        { path: 'settings.txt', line: 2, text: redacted },
      ]);
      expect(workspace.search(word)).toEqual([]);
    });

    it('refuses an edit when the new or the existing content has the password', () => {
      expect(() => workspace.propose('new.txt', `${line}\n`)).toThrow('Potential secret');
      expect(() => workspace.propose('settings.txt', 'first\nlast\n'))
        .toThrow('Potential secret');
    });
  });

  it.each(ordinary)('accepts an edit with ordinary text: %s', text => {
    expect(workspace.propose('notes.txt', text).after).toBe(text);
  });
});
