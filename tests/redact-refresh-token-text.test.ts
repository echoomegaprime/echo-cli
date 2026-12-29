import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace, redact } from '../src/code/workspace.js';

const hidden = 'q'.repeat(12);
const roots: string[] = [];

function folder(): string {
  const root = mkdtempSync(join(tmpdir(), 'echo-refresh-text-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe('redact refresh tokens and passphrases in file text', () => {
  it.each([
    'refresh_token', 'refresh-token', 'refreshToken', 'REFRESH_TOKEN', 'GOOGLE_REFRESH_TOKEN',
    'passphrase', 'Passphrase', 'PASSPHRASE', 'key_passphrase',
    'access_token', 'password',
  ])('hides the value of %s and keeps the text around it', name => {
    const cases = [
      [`{"${name}" : "${hidden} two words", "next": 1}`,
        `{"${name}" : "[REDACTED]", "next": 1}`],
      [`{'${name}':'${hidden}'}`, `{'${name}':'[REDACTED]'}`],
      [`before ${name} = "${hidden} two words" after`, `before ${name} = "[REDACTED]" after`],
      [`${name}:  '${hidden}, two; words' after`, `${name}:  '[REDACTED]' after`],
      [String.raw`${name} = \"${hidden} two words\" after`,
        String.raw`${name} = \"[REDACTED]\" after`],
      [`before\n${name}=${hidden}\nafter`, `before\n${name}=[REDACTED]\nafter`],
      [`${name}: ${hidden}, after`, `${name}: [REDACTED], after`],
    ];
    for (const [input, expected] of cases) {
      expect(redact(input)).toBe(expected);
      expect(redact(expected)).toBe(expected);
    }
  });

  it.each([
    'refresh_token_expires_in = 3600',
    '{"refresh_token_expires_in": "one hour"}',
    'passphrase_hint: "first pet"',
    'passphrase_hint=pet',
    'A refresh token is renewed daily; the refresh_token field is described below.',
    'Enter the passphrase, then continue. The "passphrase" field is required.',
  ])('keeps %s and accepts it in an edit', text => {
    expect(redact(text)).toBe(text);
    expect(new Workspace(folder()).propose('notes.txt', text).after).toBe(text);
  });

  it('hides the values in Workspace.read and Workspace.search', () => {
    const root = folder();
    writeFileSync(join(root, 'sample.txt'), [
      'first line',
      `"passphrase": "${hidden} \\`,
      `  ${hidden}",`,
      `GOOGLE_REFRESH_TOKEN=${hidden}`,
      'last line',
    ].join('\n'));
    const workspace = new Workspace(root);

    expect(workspace.read('sample.txt')).toBe([
      'first line',
      '"passphrase": "[REDACTED]",',
      'GOOGLE_REFRESH_TOKEN=[REDACTED]',
      'last line',
    ].join('\n'));
    expect(workspace.search(hidden)).toEqual([]);
    expect(workspace.search('passphrase')).toEqual([
      { path: 'sample.txt', line: 2, text: '"passphrase": "[REDACTED]",' },
    ]);
    expect(workspace.search('GOOGLE_REFRESH_TOKEN')).toEqual([
      { path: 'sample.txt', line: 4, text: 'GOOGLE_REFRESH_TOKEN=[REDACTED]' },
    ]);
  });

  it.each([
    `GOOGLE_REFRESH_TOKEN=${hidden}`,
    `{"refresh_token": "${hidden}"}`,
    `passphrase: "${hidden} two words"`,
  ])('refuses an edit when the new or the existing content has %s', text => {
    const root = folder();
    writeFileSync(join(root, 'existing.txt'), text);
    const workspace = new Workspace(root);

    expect(() => workspace.propose('new.txt', text)).toThrow('Potential secret');
    expect(() => workspace.propose('existing.txt', 'plain text')).toThrow('Potential secret');
  });
});
