import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTurn } from '../src/code/agent.js';
import { SessionStore } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';

const hidden = 'q'.repeat(12);
const other = 'w'.repeat(12);
const marker = '[REDACTED]';
const large = '123456789012345678901234567890';
const names = [
  'password', 'api_key', 'access_token', 'client_secret', 'refresh_token',
];
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'json-list-secret-'));
  roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const id = store.create(root, 'fixture').id;
  const file = () => readFileSync(join(store.directory, `${id}.json`), 'utf8');
  const save = (content: string): string => {
    store.append(id, { role: 'user', content });
    return store.get(id).messages.at(-1)!.content;
  };
  return { store, id, file, save, workspace: new Workspace(root, [store.directory]) };
}

describe('credentials in a JSON message without action and content', () => {
  describe.each(names)('a list in the field %s', name => {
    const config = (value: unknown) => ({
      host: 'db.example', [name]: value, port: 5432, tags: ['red', 'blue'],
    });
    it.each([
      ['at the top level', config],
      ['in a nested object', (value: unknown) => ({ outer: { deep: config(value) }, count: 3 })],
      ['in a list', (value: unknown) => [config(value), 'kept', [config(value)]]],
    ])('is hidden %s, and the other fields stay', (_place, message) => {
      const { file, save } = setup();
      for (const indent of [undefined, 2]) {
        const saved = save(JSON.stringify(message([hidden, other]), null, indent));
        expect(JSON.parse(saved)).toEqual(message(marker));
        expect(saved).toBe(JSON.stringify(message(marker), null, indent));
      }
      expect(file()).not.toContain(hidden);
      expect(file()).not.toContain(other);
    });
  });

  it.each([
    ['brackets and quotes in the texts', `["]}\\"${hidden}", "[{", "${hidden}"]`],
    ['lists and objects in the list', `[["${hidden}"], {"a": ["${hidden}"]}, "${hidden}"]`],
    ['an object', `{"old": "${hidden}", "new": ["${hidden}"]}`],
    ['a single text', `"one \\"${hidden}\\" two"`],
  ])('hides a field with %s and keeps the text around it', (_kind, value) => {
    const { file, save } = setup();
    const message = (text: string) =>
      `{\n\t"big": ${large},\n\t"password" : ${text},\n\t"after": [1.50, "kept"]\n}\n`;
    expect(save(message(value))).toBe(message(`"${marker}"`));
    expect(file()).not.toContain(hidden);
  });

  it('hides a field whose name is written with an escape', () => {
    const { save } = setup();
    expect(save(`{"pass\\u0077ord":["${hidden}"],"port":1}`))
      .toBe(`{"pass\\u0077ord":"${marker}","port":1}`);
  });

  it('hides every field when a name occurs twice', () => {
    const { save } = setup();
    expect(save(`{"password":["${hidden}"],"password":""}`))
      .toBe(`{"password":"${marker}","password":""}`);
  });

  it('hides an assignment in another text and stays valid JSON', () => {
    const { file, save } = setup();
    const message = (value: string) => ({ notes: [`password=${value}`, 'type password:'] });
    expect(JSON.parse(save(JSON.stringify(message(hidden))))).toEqual(message(marker));
    expect(file()).not.toContain(hidden);
  });

  it('hides a private key whose lines are a list', () => {
    const { file, save } = setup();
    const [begin, end] = ['BEGIN', 'END'].map(word => `-----${word} PRIVATE KEY-----`);
    expect(JSON.parse(save(JSON.stringify({ lines: [begin, hidden, end], port: 1 }))))
      .toEqual({ lines: ['[REDACTED PRIVATE KEY]'], port: 1 });
    expect(file()).not.toContain(hidden);
  });

  it.each([
    ['an object', `{\r\n    "host" : "caf\\u00e9",\n\n  "big": ${large}, "list": [ 1.0, null ]}\n`],
    ['a list', `[ ${large},\n  {"tags": ["secret", "password"]}, -0, 1E3, true ]`],
    ['a text that ends with a label', '{"steps":["type password:"]}'],
    ['empty containers', ' { "a" : [ ], "b" : { } } '],
  ])('keeps %s without a credential exactly', (_kind, content) => {
    const { save } = setup();
    expect(save(content)).toBe(content);
  });

  it.each(['Plain words, [a list] and {braces}.', '42', '"a quoted text"'])(
    'keeps the text %s', content => {
      const { save } = setup();
      expect(save(content)).toBe(content);
    });

  it('does not send the listed texts to the model', async () => {
    const { store, id, file, workspace } = setup();
    const seen: string[] = [];
    const result = await runTurn({
      workspace, store, sessionId: id,
      prompt: JSON.stringify({ host: 'db.example', password: [hidden, other], tags: ['red'] }),
      model: {
        next: async messages => {
          seen.push(messages.at(-1)!.content);
          return { action: 'final', content: 'done' };
        },
      },
    });

    expect(result.status).toBe('completed');
    expect(seen.map(content => JSON.parse(content) as unknown))
      .toEqual([{ host: 'db.example', password: marker, tags: ['red'] }]);
    expect(file()).not.toContain(hidden);
    expect(file()).not.toContain(other);
  });
});
