import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Workspace } from '../src/code/workspace.js';

describe('Workspace.search line numbers', () => {
  it('maps redacted multiline secrets back to their on-disk lines', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-workspace-search-'));
    try {
      const fakeCredential = 'x'.repeat(24);
      const content = [
        'needle above',
        '-----BEGIN FAKE PRIVATE KEY-----',
        'key material',
        '-----END FAKE PRIVATE KEY-----',
        'needle after first',
        '-----BEGIN FAKE PRIVATE KEY-----',
        'more key material',
        '-----END FAKE PRIVATE KEY-----',
        'secret =\\"' + fakeCredential + '\\',
        'continued\\"',
        'needle after all secrets',
        'ordinary needle',
      ].join('\n');
      writeFileSync(join(root, 'sample.txt'), content);
      const workspace = new Workspace(root);

      expect(workspace.read('sample.txt')).toBe([
        'needle above',
        '[REDACTED PRIVATE KEY]',
        'needle after first',
        '[REDACTED PRIVATE KEY]',
        'secret =\\"[REDACTED]\\"',
        'needle after all secrets',
        'ordinary needle',
      ].join('\n'));
      expect(workspace.search('needle')).toEqual([
        { path: 'sample.txt', line: 1, text: 'needle above' },
        { path: 'sample.txt', line: 5, text: 'needle after first' },
        { path: 'sample.txt', line: 11, text: 'needle after all secrets' },
        { path: 'sample.txt', line: 12, text: 'ordinary needle' },
      ]);
      expect(workspace.search('key material')).toEqual([]);
      expect(workspace.search(fakeCredential)).toEqual([]);
      expect(workspace.search('REDACTED PRIVATE KEY')).toEqual([
        { path: 'sample.txt', line: 2, text: '[REDACTED PRIVATE KEY]' },
        { path: 'sample.txt', line: 6, text: '[REDACTED PRIVATE KEY]' },
      ]);
      expect(readFileSync(join(root, 'sample.txt'), 'utf8')).toBe(content);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
