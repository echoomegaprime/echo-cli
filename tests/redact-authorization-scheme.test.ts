import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace, redact } from '../src/code/workspace.js';

const credential = 'q'.repeat(24);
const workspaces: string[] = [];

afterEach(() => {
  for (const path of workspaces.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe('redact Authorization scheme credentials', () => {
  it.each([
    `Authorization: Bearer ${credential}`,
    `authorization=${credential}`,
    `Authorization: bEaReR ${credential}`,
    `curl -H "Authorization: Basic ${credential}" https://example.test`,
    `Authorization: "Bearer ${credential}"; next line`,
    `Authorization: 'Basic ${credential}' words after`,
  ])('redacts credentials and preserves surrounding text', input => {
    const output = redact(input);
    expect(output).not.toContain(credential);
    expect(output).toContain('[REDACTED]');
    expect(redact(output)).toBe(output);
  });

  it('does not consume the line after a scheme without a credential', () => {
    expect(redact('Authorization: Bearer\nnext line')).toBe('Authorization: [REDACTED]\nnext line');
  });

  it('keeps JSON valid when a string contains a header', () => {
    const output = redact(JSON.stringify({ header: `Authorization: Bearer ${credential}` }));
    expect(JSON.parse(output)).toEqual({ header: 'Authorization: [REDACTED]' });
  });

  it('redacts the credential through Workspace.read while keeping other lines', () => {
    const root = mkdtempSync(join(tmpdir(), 'echo-redact-'));
    workspaces.push(root);
    writeFileSync(join(root, 'request.txt'), `first\nAuthorization: Bearer ${credential}\nlast\n`);
    expect(new Workspace(root).read('request.txt')).toBe('first\nAuthorization: [REDACTED]\nlast\n');
  });

  it('preserves existing redaction behavior and unrelated prose', () => {
    expect(redact('api_key=plain-value')).toBe('api_key=[REDACTED]');
    expect(redact('password: "plain-value"')).toBe('password: "[REDACTED]"');
    expect(redact('Authorization: plain-value')).toBe('Authorization: [REDACTED]');
    expect(redact('Bearer token is mentioned here')).toBe('Bearer token is mentioned here');
  });
});
