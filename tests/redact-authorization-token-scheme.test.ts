import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace, redact } from '../src/code/workspace.js';

const credential = 'a1'.repeat(20);
const schemes = ['Token', 'ApiKey', 'token', 'APIKEY', 'tOkEn'];
const workspaces: string[] = [];

afterEach(() => {
  for (const path of workspaces.splice(0)) rmSync(path, { recursive: true, force: true });
});

function workspaceWith(text: string): Workspace {
  const root = mkdtempSync(join(tmpdir(), 'echo-redact-'));
  workspaces.push(root);
  writeFileSync(join(root, 'request.txt'), text);
  return new Workspace(root);
}

describe.each(schemes)('redact an Authorization header with the scheme %s', scheme => {
  it.each([
    [`Authorization: ${scheme} ${credential}`, 'Authorization: [REDACTED]'],
    [`Authorization: ${scheme}   ${credential} after`, 'Authorization: [REDACTED] after'],
    [`Authorization: ${scheme} ${'z'.repeat(16)}`, 'Authorization: [REDACTED]'],
    [`Proxy-Authorization: ${scheme} ${credential}`, 'Proxy-Authorization: [REDACTED]'],
    [`Authorization=${scheme} ${credential}`, 'Authorization= [REDACTED]'],
    [`Authorization: "${scheme} ${credential}"; next`, 'Authorization: "[REDACTED]"; next'],
    [`Authorization: ${scheme} ab,${credential}; next`, 'Authorization: [REDACTED]; next'],
    [`curl -H "Authorization: ${scheme} ${credential}" https://example.test`,
      'curl -H "Authorization: [REDACTED]" https://example.test'],
  ])('replaces only the scheme and the credential of %j', (input, expected) => {
    expect(redact(input)).toBe(expected);
    expect(redact(expected)).toBe(expected);
  });

  it('keeps JSON valid when a string contains the header', () => {
    const header = `Authorization: ${scheme} ${credential}`;
    const output = redact(JSON.stringify({ header, command: `curl -H "${header}" address` }));
    expect(JSON.parse(output)).toEqual({
      header: 'Authorization: [REDACTED]',
      command: 'curl -H "Authorization: [REDACTED]" address',
    });
  });

  it('hides the credential in Workspace.read and Workspace.search', () => {
    const workspace = workspaceWith(`first\nAuthorization: ${scheme} ${credential}\nlast\n`);
    expect(workspace.read('request.txt')).toBe('first\nAuthorization: [REDACTED]\nlast\n');
    expect(workspace.search('Authorization')).toEqual([
      { path: 'request.txt', line: 2, text: 'Authorization: [REDACTED]' },
    ]);
    expect(workspace.search(credential)).toEqual([]);
  });

  it.each(['', '  '])('keeps the line after a scheme without a credential, ended by %j', end => {
    const output = redact(`Authorization: ${scheme}${end}\n${credential}\nlast`);
    expect(output).toBe(`Authorization: [REDACTED]${end}\n${credential}\nlast`);
  });

  it('keeps ordinary words after the scheme word', () => {
    expect(redact(`Authorization: ${scheme} based access is described below`))
      .toBe('Authorization: [REDACTED] based access is described below');
  });
});

describe('redact other Authorization headers as before', () => {
  it.each([`Basic ${credential}`, `Bearer ${credential}`, 'Bearer short', 'plain-value'])(
    'replaces the whole value %j', value => {
      expect(redact(`Authorization: ${value}`)).toBe('Authorization: [REDACTED]');
    });
});
