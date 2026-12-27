import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace, redact } from '../src/code/workspace.js';

const hidden = 'q'.repeat(12);
const workspaces: string[] = [];

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'echo-quoted-key-'));
  workspaces.push(root);
  return root;
}

afterEach(() => {
  for (const path of workspaces.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe('redact credential names in quotes', () => {
  it.each([
    'api_key', 'api-key', 'apiKey', 'access_token', 'access-token', 'accessToken',
    'secret', 'client_secret', 'password', 'DB_PASSWORD', 'authorization', 'Authorization',
  ])('hides the quoted value of %s in either quote style', name => {
    expect(redact(`{"${name}": "${hidden}"}`)).toBe(`{"${name}": "[REDACTED]"}`);
    expect(redact(`{'${name}' : '${hidden}'}`)).toBe(`{'${name}' : '[REDACTED]'}`);
    expect(redact(`{'${name}':"${hidden}"}`)).toBe(`{'${name}':"[REDACTED]"}`);
  });

  it.each([
    ['"password": "several plain words", "next": 1', '"password": "[REDACTED]", "next": 1'],
    [String.raw`"password": "one\"two three" end`, '"password": "[REDACTED]" end'],
    [String.raw`'password': 'one\'two three' end`, "'password': '[REDACTED]' end"],
    [String.raw`"password": "one two\\", "next": "kept"`,
      '"password": "[REDACTED]", "next": "kept"'],
    ['"password": "one \\\n two" end', '"password": "[REDACTED]" end'],
    ['"password": "one \\\r\n two" end', '"password": "[REDACTED]" end'],
    ['"password": "it\'s, one; two}" end', '"password": "[REDACTED]" end'],
    [`"Authorization": "Bearer ${hidden}"`, '"Authorization": "[REDACTED]"'],
    [`'Authorization': 'Basic ${hidden}'`, "'Authorization': '[REDACTED]'"],
  ])('hides the whole value in %s', (input, expected) => {
    expect(redact(input)).toBe(expected);
    expect(redact(expected)).toBe(expected);
  });

  it.each([undefined, 2])('keeps JSON valid and other fields intact with indent %s', indent => {
    const settings = {
      name: 'demo service', password: 'two "quoted" words \\', apiKey: hidden,
      Authorization: `Bearer ${hidden}`, nested: { client_secret: hidden, port: 8080 },
      access_token: null, tags: ['password', 'kept'],
    };
    const output = redact(JSON.stringify(settings, null, indent));
    expect(JSON.parse(output)).toEqual({
      ...settings, password: '[REDACTED]', apiKey: '[REDACTED]', Authorization: '[REDACTED]',
      nested: { client_secret: '[REDACTED]', port: 8080 },
    });
    expect(redact(output)).toBe(output);
  });

  it.each([
    '{"password": {"hint": "kept words"}, "next": "kept"}',
    '{"secret": null, "api_key": true, "authorization": false, "next": "kept"}',
    'The "password" field and the \'secret\' tab are described here.',
  ])('returns %s unchanged', input => {
    expect(redact(input)).toBe(input);
  });

  it('hides the value in Workspace.read and Workspace.search', () => {
    const root = workspace();
    writeFileSync(join(root, 'settings.json'), `{\n  "password": "${hidden} tail"\n}\n`);
    const ws = new Workspace(root);
    expect(ws.read('settings.json')).toBe('{\n  "password": "[REDACTED]"\n}\n');
    expect(ws.search('password')).toEqual([
      { path: 'settings.json', line: 2, text: '  "password": "[REDACTED]"' },
    ]);
    expect(ws.search(hidden)).toEqual([]);
  });

  it.each([' +', ''])('hides a private key split over literals joined by "%s"', joint => {
    const label = 'PRIVATE KEY-----';
    const value = ['-----BEGIN ' + label, hidden, '-----END ' + label]
      .map(piece => `"${piece}\\n"`).join(`${joint}\n    `);
    const root = workspace();
    writeFileSync(join(root, 'settings.txt'), `{\n  "client_secret": ${value},\n  "next": 1\n}\n`);
    const ws = new Workspace(root);
    const output = ws.read('settings.txt');
    expect(output).toBe('{\n  "client_secret": "[REDACTED]",\n  "next": 1\n}\n');
    expect(redact(output)).toBe(output);
    expect(ws.search(hidden)).toEqual([]);
  });

  it('refuses a proposal with a quoted credential name and a real value', () => {
    const ws = new Workspace(workspace());
    expect(() => ws.propose('settings.json', `{"password": "${hidden}"}`))
      .toThrow('Potential secret');
    expect(ws.propose('settings.json', '{"password": null}').status).toBe('pending');
  });
});
