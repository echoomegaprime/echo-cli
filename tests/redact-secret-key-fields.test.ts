import { describe, expect, it } from 'vitest';
import { redactDeep } from '../src/code/tools/util.js';
import { MediaCollector, defaultMediaConfig, type Json } from '../src/prime/media-collect.js';
import { MediaJobs } from '../src/prime/media-jobs.js';

const requestId = 'fedcba98-7654-3210-fedc-ba9876543210';
const hidden = 'plain text';
const marker = '[REDACTED]';

async function mediaResult(answer: Json): Promise<unknown> {
  const config = defaultMediaConfig();
  const jobs = new MediaJobs({
    invoke: async () => ({ ok: true as const, body: answer }),
    describe: () => ({ kind: 'other' as const, provider: 'fixture', label: 'Fixture' }),
    config, collector: new MediaCollector({ config }), owner: 'owner',
  });
  const executed = await jobs.execute(requestId, 'echo.fixture.answer', {});
  expect(executed.state).toBe('returned');
  return executed.result;
}

describe.each([
  { name: 'redactDeep', shown: async (answer: Json): Promise<unknown> => redactDeep(answer) },
  { name: 'MediaJobs result', shown: mediaResult },
])('$name secret key fields', ({ shown }) => {
  it.each([
    'secret_key', 'secret-key', 'secretKey', 'secretkey', 'SecretKey', 'SECRET_KEY',
    'secret_access_key', 'secret-access-key', 'secretAccessKey', 'SecretAccessKey',
    'secretaccesskey', 'SECRET_ACCESS_KEY',
    'aws_secret_access_key', 'AWS_SECRET_ACCESS_KEY', 'awsSecretAccessKey',
    'django_secret_key', 'X-Secret-Key', 'service.secret_key',
  ])('hides the text in %s', async name => {
    expect(await shown({ [name]: hidden, label: 'ordinary' }))
      .toEqual({ [name]: marker, label: 'ordinary' });
  });

  it('hides them in nested objects, in lists and in objects under such a name', async () => {
    expect(await shown({
      storage: { login: { aws_secret_access_key: hidden, host: 'local' } },
      items: [{ secret_key: hidden }, [{ SecretAccessKey: hidden, label: 'second' }]],
      secretKey: { note: 'kept', secret_key: hidden },
    })).toEqual({
      storage: { login: { aws_secret_access_key: marker, host: 'local' } },
      items: [{ secret_key: marker }, [{ SecretAccessKey: marker, label: 'second' }]],
      secretKey: { note: 'kept', secret_key: marker },
    });
  });

  it.each(['secret_key', 'secretAccessKey', 'aws_secret_access_key'])(
    'keeps empty text, other types and objects under %s', async name => {
      for (const value of ['', 0, 7, true, false, null, { type: 'string' }]) {
        expect(await shown({ [name]: value })).toEqual({ [name]: value });
      }
    });

  it('keeps fields that only begin with such a name, and ordinary fields', async () => {
    const answer = {
      secret_key_id: 'key 7', secret_key_path: 'conf/app', secret_access_key_id: 'key 8',
      secretAccessKeyId: 'key 9', public_key: 'shared', key: 'ordinary',
    };
    expect(await shown(answer)).toEqual(answer);
  });

  it.each([
    'password', 'passphrase', 'client_secret', 'authorization', 'api_key', 'private_key',
    'access_token', 'refresh_token',
  ])('still hides the text in %s', async name => {
    expect(await shown({ [name]: hidden })).toEqual({ [name]: marker });
  });
});
