import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace, redact } from '../src/code/workspace.js';

const value = 'sample-' + 'x'.repeat(12) + '/tail';
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('redact compound secret access key names', () => {
  it.each([
    [`AWS_SECRET_ACCESS_KEY=${value}`, 'AWS_SECRET_ACCESS_KEY=[REDACTED]'],
    [`aws_secret_access_key = ${value}`, 'aws_secret_access_key = [REDACTED]'],
    [`AWS_SECRET_ACCESS_KEY: ${value}`, 'AWS_SECRET_ACCESS_KEY: [REDACTED]'],
    [`{"AWS_SECRET_ACCESS_KEY": "${value}"}`, '{"AWS_SECRET_ACCESS_KEY": "[REDACTED]"}'],
    [`{"SecretAccessKey":"${value}"}`, '{"SecretAccessKey":"[REDACTED]"}'],
    [`secretAccessKey: '${value}'`, "secretAccessKey: '[REDACTED]'"],
  ])('redacts %s', (input, expected) => {
    expect(redact(input)).toBe(expected);
    expect(redact(expected)).toBe(expected);
  });

  it('keeps JSON valid and ordinary prose unchanged', () => {
    const output = redact(`{"SecretAccessKey":"${value}","keep":"value"}`);
    expect(JSON.parse(output)).toEqual({ SecretAccessKey: '[REDACTED]', keep: 'value' });
    expect(redact('Rotate the secret access key in the vault every 90 days.'))
      .toBe('Rotate the secret access key in the vault every 90 days.');
  });

  it('redacts workspace reads and searches while preserving line numbers', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-aws-secret-key-'));
    roots.push(root);
    writeFileSync(join(root, 'deploy.yml'), `before: keep\nAWS_SECRET_ACCESS_KEY: ${value}\nafter: keep\n`);
    const workspace = new Workspace(root);
    expect(workspace.read('deploy.yml')).toBe('before: keep\nAWS_SECRET_ACCESS_KEY: [REDACTED]\nafter: keep\n');
    expect(workspace.search(value)).toEqual([]);
    expect(workspace.search('AWS_SECRET')).toEqual([
      { path: 'deploy.yml', line: 2, text: 'AWS_SECRET_ACCESS_KEY: [REDACTED]' },
    ]);
    expect(() => workspace.propose('deploy.yml', `AWS_SECRET_ACCESS_KEY=${value}`))
      .toThrow('Potential secret');
  });
});
