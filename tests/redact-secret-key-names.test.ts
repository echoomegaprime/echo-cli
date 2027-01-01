import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace, redact } from '../src/code/workspace.js';

const hidden = 'q'.repeat(12);
const roots: string[] = [];

function folder(): string {
  const root = mkdtempSync(join(tmpdir(), 'echo-secret-key-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe('redact values of secret key names in file text', () => {
  it.each([
    'SECRET_KEY', 'secret_key', 'secret-key', 'secretKey', 'DJANGO_SECRET_KEY',
    'AWS_SECRET_ACCESS_KEY', 'aws_secret_access_key', 'secret-access-key', 'secretAccessKey',
    'password', 'client_secret',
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
    [`SECRET_KEY =\nPASSWORD = ${hidden}`, 'SECRET_KEY =\nPASSWORD = [REDACTED]'],
    [`secret_key:\n  password: ${hidden}`, 'secret_key:\n  password: [REDACTED]'],
    [`secret_key:\n  client_secret: ${hidden}`, 'secret_key:\n  client_secret: [REDACTED]'],
    ['SECRET_KEY=\nDEBUG=True', 'SECRET_KEY=\nDEBUG=True'],
  ])('does not take the next name for the value of an empty name in %j', (input, expected) => {
    expect(redact(input)).toBe(expected);
    expect(redact(expected)).toBe(expected);
  });

  it.each([
    `password:\n  secret_key: ${hidden}`,
    `PASSWORD=\nAWS_SECRET_ACCESS_KEY = ${hidden}`,
  ])('hides the value below an empty older name in %j', input => {
    const output = redact(input);
    expect(output).not.toContain(hidden);
    expect(redact(output)).toBe(output);
  });

  it.each([
    'secret_key_path = "conf/app"',
    'secret_key_path: conf/app',
    'secret_key_id=first',
    '{"secret_access_key_id": "first"}',
    'secret_name: app',
    'secretary: Kim',
    'secretKeyRef:\n  name: app',
    'Set the secret_key before the first start. The "secret_key" field is required.',
  ])('keeps %j and accepts it in an edit', text => {
    expect(redact(text)).toBe(text);
    expect(new Workspace(folder()).propose('notes.txt', text).after).toBe(text);
  });

  it('hides the values in Workspace.read and Workspace.search', () => {
    const root = folder();
    writeFileSync(join(root, 'sample.txt'), [
      'first line',
      `"secretKey": "${hidden} \\`,
      `  ${hidden}",`,
      `AWS_SECRET_ACCESS_KEY=${hidden}`,
      'last line',
    ].join('\n'));
    const workspace = new Workspace(root);

    expect(workspace.read('sample.txt')).toBe([
      'first line',
      '"secretKey": "[REDACTED]",',
      'AWS_SECRET_ACCESS_KEY=[REDACTED]',
      'last line',
    ].join('\n'));
    expect(workspace.search(hidden)).toEqual([]);
    expect(workspace.search('secretKey')).toEqual([
      { path: 'sample.txt', line: 2, text: '"secretKey": "[REDACTED]",' },
    ]);
    expect(workspace.search('AWS_SECRET_ACCESS_KEY')).toEqual([
      { path: 'sample.txt', line: 4, text: 'AWS_SECRET_ACCESS_KEY=[REDACTED]' },
    ]);
  });

  it.each([
    `SECRET_KEY = '${hidden} two words'`,
    `AWS_SECRET_ACCESS_KEY=${hidden}`,
    `{"secretAccessKey": "${hidden}"}`,
    `password=${hidden}`,
  ])('refuses an edit when the new or the existing content has %s', text => {
    const root = folder();
    writeFileSync(join(root, 'existing.txt'), text);
    const workspace = new Workspace(root);

    expect(() => workspace.propose('new.txt', text)).toThrow('Potential secret');
    expect(() => workspace.propose('existing.txt', 'plain text')).toThrow('Potential secret');
  });
});
