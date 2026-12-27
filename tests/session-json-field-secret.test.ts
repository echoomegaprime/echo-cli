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
        note: `access_token=${hidden} and password = "two ${hidden}"`,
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

  it.each([
    ['a space', `"one ${hidden}"`, `"${marker}"`],
    ['a comma', `'one,${hidden}'`, `'${marker}'`],
    ['a semicolon and a brace', `"one;}${hidden}"`, `"${marker}"`],
    ['an escaped quote', `"one\\" ${hidden}"`, `"${marker}"`],
    ['a line break', `"one\n${hidden}"`, `"${marker}"`],
    ['three quotes around it', `"""one "${hidden}" two"""`, `"""${marker}"""`],
    ['backticks around it', `\`one ${hidden}\``, marker],
  ])('hides a whole quoted value with %s in a note and in the content', (_kind, value, safe) => {
    const { file, save } = setup();
    const message = (text: string) => ({
      action: 'create',
      content: `password = ${text} then go on`, note: `use api_key: ${text} here`,
    });
    expect(save(message(value))).toEqual(message(safe));
    expect(file()).not.toContain(hidden);
  });

  it.each([':=', '==', '=>'])('hides a whole quoted value after the operator %s', operator => {
    const { file, save } = setup();
    const text = `password ${operator} "one ${hidden}" then go on`;
    expect(save({ action: 'create', content: text, note: text })).toEqual({
      action: 'create',
      content: expect.stringMatching(/"\[REDACTED\]" then go on$/),
      note: expect.stringMatching(/"\[REDACTED\]" then go on$/),
    });
    expect(file()).not.toContain(hidden);
  });

  it('hides a quoted value that follows a quoted label', () => {
    const { save } = setup();
    const message = (text: string) => ({
      action: 'create', content: `ask "Password: "; password = "${text}" then go on`,
    });
    expect(save(message(`one ${hidden}`))).toEqual(message(marker));
  });

  it.each([
    ['backticks', 'Set `password:` in config.yml, then run `npm start`.'],
    ['bold backticks', '**`api_key =`** and `secret:` come first\n\nthen run `npm start`'],
    ['double quotes', 'const p = getpass("Password: ")\nprint("ok")'],
    ['a string prefix', 'p = getpass(f"Password: ")\nprint("ok")'],
    ['other quotes', `run 'ask("Password: ")' and then "go on"`],
    ['three quotes', '"""Login\nPassword: """\nrun("go")\nx = """doc"""'],
    ['three quotes on their own line', 'x = """\nPassword: """\nrun(1)\ny = """doc"""'],
    ['backticks over two lines', 'p = ask(`Login\nPassword: `);\nrun(`ok`)'],
    ['a code block', '```js\nask(`Password: `)\n```\nthen run `npm start`'],
    ['quotes after an inch mark', 'a 5" pipe, getpass("Password: ")\nprint("ok")'],
    ['escaped quotes', 'run "ask(\\"Password: \\") and say(\\"ok\\")"'],
    ['a quoted name', `print('Enter "password": ')\nprint('ok')`],
  ])('keeps the text after a label in %s', (_kind, text) => {
    const { save } = setup();
    const message = { action: 'final', content: text, note: text };
    expect(save(message)).toEqual(message);
  });

  it.each([
    ['a label in backticks', (value: string) => `set \`password:\` to password = "${value}" now`],
    ['an apostrophe', (value: string) => `don't use the 'old' one, password = '${value}' now`],
    ['a single open quote', (value: string) => `a " and password = "${value}" now`],
    ['an outer quote', (value: string) => `run "export password='${value}'" now`],
    ['the same outer quote', (value: string) => `run "password="${value}"" now`],
    ['an apostrophe in the value', (value: string) => `'password = "dogs' ${value}"' now`],
  ])('hides a whole quoted value after %s', (kind, text) => {
    const { file, save } = setup();
    const message = (value: string) => ({
      action: 'create', content: text(value), note: text(value),
    });
    const safe = kind === 'an apostrophe in the value'
      ? { action: 'create', content: `'password = "${marker}"' now`,
        note: `'password = "${marker}"' now` }
      : message(marker);
    expect(save(message(`one ${hidden}`))).toEqual(safe);
    expect(file()).not.toContain(hidden);
  });

  it.each([
    ['an index', (value: string) => `config["password"] = "${value}" then go on`],
    ['an arrow', (value: string) => `'password' => '${value}' then go on`],
    ['escaped quotes', (value: string) => `curl -d "{\\"password\\":\\"${value}\\"}" now`],
    ['a JSON text', (value: string) => `{"user":"bob","api_key":"${value}","port":1}`],
  ])('hides a whole quoted value after a quoted name with %s', (_kind, text) => {
    const { file, save } = setup();
    const message = (value: string) => ({
      action: 'create', content: text(value), note: text(value),
    });
    expect(save(message(`one ${hidden}`))).toEqual(message(marker));
    expect(file()).not.toContain(hidden);
  });

  it.each([
    '', '!', '*', '/', '+', '-', '.', '(', ')', 'é',
  ])('hides a whole value that starts with "%s" after an earlier quote', first => {
    const { file, save } = setup();
    const texts = [
      (value: string) => `run("""\nselect 1;\n""", password="${value}")`,
      (value: string) => `a " and password = "${value}" now`,
      (value: string) => `run "password="${value}"" now`,
      (value: string) => `user = "a:"; password = "${value}" now`,
    ];
    for (const text of texts) {
      const message = (value: string) => ({
        action: 'create', content: text(value), note: text(value),
      });
      expect(save(message(`${first}one ${hidden}`))).toEqual(message(marker));
    }
    expect(file()).not.toContain(hidden);
  });

  it.each([
    ['an escaped quote inside escaped quotes',
      String.raw`"{\"password\":\"one \\\" ${hidden}\"}" now`,
      String.raw`"{\"password\":\"${marker}\"}" now`],
    ['no closing quote', `password = "one ${hidden}\nthen go on`,
      `password = "${marker}\nthen go on`],
    ['a stray quote after an earlier name', `a password: " x, password = "one ${hidden}" now`,
      `a password: "${marker}""${marker}" now`],
    ['a number after a quoted name', `{"password":${'7'.repeat(9)},"port":1}`,
      `{"password":${marker},"port":1}`],
  ])('hides a value with %s', (_kind, text, safe) => {
    const { save } = setup();
    expect(save({ action: 'create', content: text, note: text }))
      .toEqual({ action: 'create', content: safe, note: safe });
  });

  it('hides a private key that is split over quoted parts', () => {
    const { save } = setup();
    const [begin, end] = ['BEGIN', 'END'].map(word => `-----${word} PRIVATE KEY-----`);
    const content = `password = "${begin}" + "${hidden}" + "${end}" then go on`;
    expect(save({ action: 'create', content }))
      .toEqual({ action: 'create', content: `password = "${marker}" then go on` });
  });

  it('keeps a message without a credential', () => {
    const { save } = setup();
    const message = {
      action: 'create', content: 'A "quoted" text about a password.', path: 'src/code/sessions.ts',
      count: 3, ratio: 0.5, enabled: true, tags: ['secret', 'kept'], nested: { port: 8080 },
      password: null, secret: false, api_key: '', note: 'password = "" is empty',
    };
    expect(save(message)).toEqual(message);
  });
});
