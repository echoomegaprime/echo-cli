import { describe, expect, it, vi } from 'vitest';
import { envelope, type AutonomyEvent } from '../src/code/tools/autonomy.js';
import { PrimeHub, type McpConnection } from '../src/prime/hub.js';

const context = { owner: true, prompt: 'inspect ESH', sessionId: 'prefixed-secret-session' };
const hidden = 'placeholder value';
const asText = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

describe('ESH receipt fields with a prefixed credential name', () => {
  it.each([
    'db_password', 'DB_PASSWORD', 'client_secret', 'clientSecret', 'proxy-authorization',
    'openai_api_key', 'openaiApiKey', 'x-api-key', 'github_access_token', 'githubAccessToken',
    'github-access-token', 'password', 'secret', 'authorization', 'api_key', 'access_token',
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
      ok: true, audit_id: 'audit-prefixed-1', tier: 1, needs: ['shell.execute'], verdict: 'explain',
      password_policy: 'twelve characters', secret_count: 'three', api_key_id: 'first',
      db_password: 7, client_secret: false, openai_api_key: null, github_access_token: '',
    };
    expect(envelope(body)).toEqual(body);
    expect(envelope(asText(body))).toEqual(body);
  });

  it.each([false, true])('hides the value in esh_verb and its event (MCP %s)', async mcp => {
    const receipt = {
      ok: true, audit_id: 'audit-prefixed-1', db_password: hidden,
      data: { rows: [{ clientSecret: hidden, password_policy: 'twelve characters' }] },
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
    const expected = {
      state: 'returned', audit_id: 'audit-prefixed-1',
      receipt: {
        ok: true, audit_id: 'audit-prefixed-1', db_password: '[REDACTED]',
        data: { rows: [{ clientSecret: '[REDACTED]', password_policy: 'twelve characters' }] },
      },
    };
    expect(result).toMatchObject(expected);
    expect(events.find(event => event.type === 'tool_result')?.result).toMatchObject(expected);
    expect(JSON.stringify([result, events])).not.toContain(hidden);
  });
});
