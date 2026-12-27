import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTurn } from '../src/code/agent.js';
import { SessionStore } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';

const hidden = 'q'.repeat(12);
const marker = '[REDACTED]';
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'json-field-secret-'));
  roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const id = store.create(root, 'fixture').id;
  const file = () => readFileSync(join(store.directory, `${id}.json`), 'utf8');
  const save = (value: unknown): unknown => {
    store.append(id, { role: 'user', content: JSON.stringify(value) });
    return JSON.parse(store.get(id).messages.at(-1)!.content);
  };
  return { store, id, file, save, workspace: new Workspace(root, [store.directory]) };
}

describe('credentials in a JSON message with action and content', () => {
  it.each([
    'password', 'api_key', 'access_token', 'secret', 'authorization', 'apiKey', 'client_secret',
  ])('hides the field %s at the top level, in an object and in a list', name => {
    const { file, save } = setup();
    const field = { [name]: `${hidden} two "words"` };
    const base = { action: 'create', content: 'hello' };

    expect(save({ ...base, ...field, nested: { deep: field }, list: [field] })).toEqual({
      ...base, [name]: marker, nested: { deep: { [name]: marker } }, list: [{ [name]: marker }],
    });
    expect(file()).not.toContain(hidden);
  });

  it.each([
    ['a number', Number('7'.repeat(9))], ['a list', [hidden]], ['an object', { value: hidden }],
  ])('hides a credential field that holds %s', (_kind, value) => {
    const { save } = setup();
    expect(save({ action: 'create', content: 'hello', password: value }))
      .toEqual({ action: 'create', content: 'hello', password: marker });
  });

  it('hides an assignment in the text or the name of another field', () => {
    const { file, save } = setup();
    const text = `access_token=${hidden}`;
    expect(save({ action: 'create', content: 'hello', note: `use ${text} here`, [text]: 1 }))
      .toEqual({
        action: 'create', content: 'hello',
        note: `use access_token=${marker} here`, [`access_token=${marker}`]: 1,
      });
    expect(file()).not.toContain(hidden);
  });

  it('does not send the credential to the model', async () => {
    const { store, id, file, workspace } = setup();
    const seen: string[] = [];
    const result = await runTurn({
      workspace, store, sessionId: id,
      prompt: JSON.stringify({
        action: 'create', content: 'hello', api_key: hidden, nested: { password: hidden },
        note: `access_token=${hidden}`,
      }),
      model: {
        next: async messages => {
          seen.push(JSON.stringify(messages));
          return { action: 'final', content: 'done' };
        },
      },
    });

    expect(result.status).toBe('completed');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('hello');
    expect(seen[0]).not.toContain(hidden);
    expect(file()).not.toContain(hidden);
  });

  it('hides a quoted password in the content and keeps the text after it', () => {
    const { save } = setup();
    expect(save({ action: 'create', content: `password = "${hidden}" then go on`, count: 3 }))
      .toEqual({ action: 'create', content: `password = "${marker}" then go on`, count: 3 });
  });

  it('keeps a message without a credential', () => {
    const { save } = setup();
    const message = {
      action: 'create', content: 'A "quoted" text about a password.', path: 'src/code/sessions.ts',
      count: 3, ratio: 0.5, enabled: true, tags: ['secret', 'kept'], nested: { port: 8080 },
      password: null, secret: false, api_key: '',
    };
    expect(save(message)).toEqual(message);
  });
});
