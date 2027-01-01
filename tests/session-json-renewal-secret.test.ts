import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from '../src/code/sessions.js';

const hidden = 'q'.repeat(12);
const marker = '[REDACTED]';
const base = { action: 'create', content: 'hello' };
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'json-renewal-secret-'));
  roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const id = store.create(root, 'fixture').id;
  const file = () => readFileSync(join(store.directory, `${id}.json`), 'utf8');
  const save = (value: unknown): unknown => {
    store.append(id, { role: 'user', content: JSON.stringify(value) });
    return JSON.parse(store.get(id).messages.at(-1)!.content);
  };
  return { file, save };
}

describe('renewal credentials in a JSON message with action and content', () => {
  it.each([
    'refresh_token', 'refresh-token', 'refreshToken', 'REFRESH_TOKEN', 'google_refresh_token',
    'passphrase', 'Passphrase', 'key_passphrase',
    'secret_key', 'secret-key', 'secretKey', 'SECRETKEY', 'django_secret_key',
    'secret_access_key', 'secret-access-key', 'secretAccessKey', 'secretaccesskey',
    'aws_secret_access_key', 'AWS_SECRET_ACCESS_KEY',
  ])('hides the field %s at the top level, in an object and in a list', name => {
    const { file, save } = setup();
    const message = (value: string) => ({
      ...base, [name]: value, count: 3,
      nested: { deep: { [name]: value, host: 'local' } }, list: [{ [name]: value }, 'kept'],
    });
    expect(save(message(`${hidden} two "words"`))).toEqual(message(marker));
    expect(file()).not.toContain(hidden);
  });

  describe.each(['refresh_token', 'passphrase', 'secret_key', 'aws_secret_access_key'])(
    'the field %s', name => {
      it.each([
        ['a number', Number('7'.repeat(9))], ['a list', [hidden]], ['an object', { value: hidden }],
        ['an empty list', []], ['an empty object', {}],
      ])('is hidden when it holds %s', (_kind, value) => {
        const { file, save } = setup();
        expect(save({ ...base, [name]: value })).toEqual({ ...base, [name]: marker });
        expect(file()).not.toContain(hidden);
      });

      it.each(['', 0, null, true, false])('stays as it is when it holds %j', value => {
        const { save } = setup();
        expect(save({ ...base, [name]: value })).toEqual({ ...base, [name]: value });
      });
    });

  it('keeps fields that only begin with such a name', () => {
    const { save } = setup();
    const message = {
      ...base, refresh_token_expires_in: 3600, passphrase_hint: 'first pet',
      secret_key_id: 'key 7', secret_access_key_id: 'key 8', nested: { secretKeyId: 'key 9' },
    };
    expect(save(message)).toEqual(message);
  });

  it.each(['password', 'api_key', 'access_token', 'client_secret', 'authorization'])(
    'still hides the field %s', name => {
      const { file, save } = setup();
      expect(save({ ...base, [name]: hidden })).toEqual({ ...base, [name]: marker });
      expect(file()).not.toContain(hidden);
    });
});
