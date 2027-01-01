import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { redactFinalContent } from '../src/code/model.js';
import { SessionStore } from '../src/code/sessions.js';
import { Workspace, redact } from '../src/code/workspace.js';

const hidden = 'q'.repeat(12);
const marker = '[REDACTED PRIVATE KEY]';
const header = (word: string, kind: string) => `-----${word} ${kind}-----`;
const armored = (kind: string) =>
  [header('BEGIN', kind), '', hidden, '=qqqq', header('END', kind)].join('\n');
const pgp = 'PGP PRIVATE KEY BLOCK';
const privateBlock = armored(pgp);
const publicBlock = armored('PGP PUBLIC KEY BLOCK');
const roots: string[] = [];

function folder(): string {
  const root = mkdtempSync(join(tmpdir(), 'echo-pgp-key-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('armored PGP private keys', () => {
  it('replaces each block and keeps the text around it', () => {
    expect(redact(`above\n${privateBlock}\nbelow\n`)).toBe(`above\n${marker}\nbelow\n`);
    expect(redact(`above\n${privateBlock}\nbetween\n${privateBlock}\nbelow`))
      .toBe(`above\n${marker}\nbetween\n${marker}\nbelow`);
  });

  it('keeps the text between a lone PEM header and a PGP block', () => {
    const before = `A PEM key starts with ${header('BEGIN', 'PRIVATE KEY')} as a header.\n`;
    expect(redact(before + privateBlock)).toBe(before + marker);
  });

  it.each(['PRIVATE KEY', 'RSA PRIVATE KEY', 'OPENSSH PRIVATE KEY'])('still hides %s', kind => {
    expect(redact(`above\n${armored(kind)}\nbelow`)).toBe(`above\n${marker}\nbelow`);
  });

  it.each([
    ['a public key block', `above\n${publicBlock}\nbelow`],
    ['prose', 'An export starts with the words PGP PRIVATE KEY BLOCK in its header.'],
  ])('returns %s unchanged', (_kind, text) => {
    expect(redact(text)).toBe(text);
  });

  it('hides the block in Workspace.read and Workspace.search', () => {
    const root = folder();
    writeFileSync(join(root, 'export.asc'),
      `needle above\n${privateBlock}\nneedle between\n${privateBlock}\nneedle below\n`);
    const workspace = new Workspace(root);
    expect(workspace.read('export.asc'))
      .toBe(`needle above\n${marker}\nneedle between\n${marker}\nneedle below\n`);
    expect(workspace.search(hidden)).toEqual([]);
    expect(workspace.search('needle')).toEqual([
      { path: 'export.asc', line: 1, text: 'needle above' },
      { path: 'export.asc', line: 7, text: 'needle between' },
      { path: 'export.asc', line: 13, text: 'needle below' },
    ]);
  });

  it('refuses a proposal with a private block and accepts a public one', () => {
    const root = folder();
    writeFileSync(join(root, 'export.asc'), privateBlock);
    const workspace = new Workspace(root);
    expect(() => workspace.propose('new.asc', privateBlock)).toThrow('Potential secret');
    expect(() => workspace.propose('export.asc', 'plain text')).toThrow('Potential secret');
    expect(workspace.propose('new.asc', publicBlock))
      .toMatchObject({ status: 'pending', after: publicBlock });
  });

  it('hides a block that is split over quoted parts in a session message', () => {
    const root = folder();
    const store = new SessionStore(join(root, 'state'));
    const id = store.create(root, 'fixture').id;
    const parts = [header('BEGIN', pgp), hidden, header('END', pgp)];
    const value = parts.map(part => `"${part}"`).join(' + ');
    store.append(id, {
      role: 'user',
      content: JSON.stringify({ action: 'create', content: `password = ${value} then go on` }),
    });
    expect(JSON.parse(store.get(id).messages[0].content))
      .toEqual({ action: 'create', content: 'password = "[REDACTED]" then go on' });
  });

  it('hides a block that runs over several strings of a final answer', () => {
    const content = JSON.stringify({
      text: `Use ${header('BEGIN', pgp)} ${hidden}`, added: [`${hidden} ${header('END', pgp)}`],
    });
    expect(redactFinalContent(content)).toBe(`{"text":"Use ${marker}"]}`);
  });
});
