import { describe, expect, it, vi } from 'vitest';
import { envelope, type AutonomyEvent } from '../src/code/tools/autonomy.js';
import { PrimeHub, type McpConnection } from '../src/prime/hub.js';

const context = { owner: true, prompt: 'inspect ESH', sessionId: 'refresh-secret-session' };
const hidden = 'placeholder value';
const asText = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

describe('ESH receipt fields for refresh tokens, passphrases and private keys', () => {
  it.each([
    'refresh_token', 'refresh-token', 'refreshToken', 'REFRESH_TOKEN',
    'google_refresh_token', 'googleRefreshToken',
    'passphrase', 'PASSPHRASE', 'key_passphrase', 'key-passphrase', 'keyPassphrase',
    'private_key', 'private-key', 'privateKey', 'PRIVATE_KEY',
    'service_private_key', 'servicePrivateKey',
    'db_password', 'clientSecret', 'authorization', 'api_key', 'access_token',
  ])('redacts %s at every depth and in JSON text', name => {
    const body = { [name]: hidden, data: { [name]: hidden, rows: [{ [name]: hidden }] } };
    const clean = {
      [name]: '[REDACTED]',
      data: { [name]: '[REDACTED]', rows: [{ [name]: '[REDACTED]' }] },
    };
    expect(envelope(body)).toEqual(clean);
    expect(envelope(asText(body))).toEqual(clean);
  });

  it('keeps other fields, non-text values and empty text', () => {
    const body = {
      ok: true, audit_id: 'audit-refresh-1', tier: 1, verdict: 'explain',
      refresh_token_expires_at: 'tomorrow', passphrase_hint: 'four words', private_key_id: 'first',
      refresh_token: 7, passphrase: false, private_key: null, refreshToken: '',
      rows: [{ passphrase: '', privateKey: '', refresh_token: null }],
    };
    expect(envelope(body)).toEqual(body);
    expect(envelope(asText(body))).toEqual(body);
  });

  it.each([false, true])('hides the values in esh_verb and its event (MCP %s)', async mcp => {
    const receipt = {
      ok: true, audit_id: 'audit-refresh-1', refresh_token: hidden,
      data: { rows: [{ key_passphrase: hidden, privateKey: hidden, private_key_id: 'first' }] },
    };
    const connection: McpConnection = {
      listTools: vi.fn(async () => [
        { name: 'esh_status', inputSchema: {} },
        { name: 'esh_verb', inputSchema: {} },
      ]),
      call: vi.fn(async name => {
        if (name === 'esh_status') return { ok: true, version: 'fixture', ledger: { ok: true } };
        return mcp ? asText(receipt) : receipt;
      }),
    };
    const events: AutonomyEvent[] = [];
    const hub = new PrimeHub({
      capabilities: [], esh: connection, autonomyEvents: event => { events.push(event); },
    });
    const tool = hub.autonomyTools().find(item => item.name === 'esh_verb')!;
    const result = await tool.run({ verb: 'cat' }, context);
    const row = {
      key_passphrase: '[REDACTED]', privateKey: '[REDACTED]', private_key_id: 'first',
    };
    const expected = {
      state: 'returned', audit_id: 'audit-refresh-1',
      receipt: {
        ok: true, audit_id: 'audit-refresh-1', refresh_token: '[REDACTED]', data: { rows: [row] },
      },
    };
    expect(result).toMatchObject(expected);
    expect(events.find(event => event.type === 'tool_result')?.result).toMatchObject(expected);
    expect(JSON.stringify([result, events])).not.toContain(hidden);
  });
});
