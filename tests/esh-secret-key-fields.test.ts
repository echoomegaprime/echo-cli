import { describe, expect, it, vi } from 'vitest';
import { envelope } from '../src/code/tools/autonomy.js';
import { EshAutonomy } from '../src/code/tools/esh.js';
import type { McpConnection } from '../src/prime/hub.js';

const context = { owner: true, prompt: 'inspect ESH', sessionId: 'secret-key-session' };
const hidden = 'placeholder value';
const marker = '[REDACTED]';
const asText = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

describe('ESH receipt fields for secret keys and secret access keys', () => {
  it.each([
    'secret_key', 'secret-key', 'secretKey', 'secretkey', 'SECRET_KEY',
    'secret_access_key', 'secret-access-key', 'secretAccessKey', 'secretaccesskey',
    'aws_secret_access_key', 'awsSecretAccessKey', 'AWS_SECRET_ACCESS_KEY',
    'django_secret_key', 'X-Secret-Key',
    'password', 'passphrase', 'client_secret', 'authorization', 'api_key', 'private_key',
    'access_token', 'refresh_token',
  ])('redacts %s at every depth and in JSON text', name => {
    const body = (value: string) => ({
      [name]: value,
      data: { [name]: value, rows: [{ [name]: value }] },
      parent: { [name]: { note: 'kept', [name]: value } },
    });
    expect(envelope(body(hidden))).toEqual(body(marker));
    expect(envelope(asText(body(hidden)))).toEqual(body(marker));
  });

  it('keeps other fields, non-text values and empty text', () => {
    const body = {
      ok: true, audit_id: 'audit-secret-key-1', tier: 1, verdict: 'explain',
      secret_key_id: 'first', secret_key_path: 'keys/first', secret_access_key_id: 'second',
      secretAccessKeyId: 'third', public_key: 'shared', key: 'name',
      secret_key: '', secretKey: 7, secret_access_key: true, secretAccessKey: false,
      aws_secret_access_key: null, django_secret_key: { note: 'kept' },
    };
    expect(envelope(body)).toEqual(body);
    expect(envelope(asText(body))).toEqual(body);
  });

  it.each([false, true])('hides the values in the esh_verb receipt (MCP %s)', async mcp => {
    const receipt = (value: string) => ({
      ok: true, audit_id: 'audit-secret-key-1', secret_key: value,
      data: { rows: [{ awsSecretAccessKey: value, secret_key_id: 'first' }] },
    });
    const connection: McpConnection = {
      listTools: vi.fn(async () => [
        { name: 'esh_status', inputSchema: {} },
        { name: 'esh_verb', inputSchema: {} },
      ]),
      call: vi.fn(async name => {
        if (name === 'esh_status') return { ok: true, version: 'fixture', ledger: { ok: true } };
        return mcp ? asText(receipt(hidden)) : receipt(hidden);
      }),
    };
    const unused = async () => { throw new Error('A read-only verb needs no ticket'); };
    const service = new EshAutonomy({ connection, prepare: unused, execute: unused });
    const result = await service.verb({ verb: 'cat', args: {} }, context);
    expect(result).toEqual({
      untrusted: true, audit_id: 'audit-secret-key-1', state: 'returned', receipt: receipt(marker),
    });
  });
});
