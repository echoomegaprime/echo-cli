import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { redact, Workspace } from '../src/code/workspace.js';

describe('redaction of quoted values with unquoted names', () => {
  it('redacts the whole quoted value and preserves surrounding text', () => {
    const hiddenWord = 'h'.repeat(24);
    const input = [
      `password = "${hiddenWord} alpha, beta; 'inner'" after`,
      `secret: 'first second, third; "inner"' after`,
      String.raw`access_token = "first\"second phrase" after`,
      'password = plain-value remains',
      'password: " next words" stays unchanged',
      'password: "" stays unchanged',
    ].join('\n');
    const output = [
      'password = "[REDACTED]" after',
      "secret: '[REDACTED]' after",
      'access_token = "[REDACTED]" after',
      'password = [REDACTED] remains',
      'password: " next words" stays unchanged',
      'password: "" stays unchanged',
    ].join('\n');

    expect(redact(input)).toBe(output);
    expect(redact(output)).toBe(output);
    expect(redact(input)).not.toContain(hiddenWord);
  });

  it('redacts Workspace reads and searches without changing search line numbers', () => {
    const hiddenWord = 'q'.repeat(24);
    const root = mkdtempSync(join(tmpdir(), 'echo-redact-quoted-'));
    try {
      writeFileSync(join(root, 'sample.txt'), `password: "${hiddenWord} hidden phrase"\nvisible line\n`);
      const workspace = new Workspace(root);

      expect(workspace.read('sample.txt')).toBe('password: "[REDACTED]"\nvisible line\n');
      expect(workspace.search(hiddenWord)).toEqual([]);
      expect(workspace.search('visible')).toEqual([
        { path: 'sample.txt', line: 2, text: 'visible line' },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
