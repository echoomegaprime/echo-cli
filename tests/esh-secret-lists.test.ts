import { describe, expect, it, vi } from 'vitest';
import { envelope, type AutonomyEvent } from '../src/code/tools/autonomy.js';
import { EshAutonomy } from '../src/code/tools/esh.js';
import type { McpConnection } from '../src/prime/hub.js';

const context = { owner: true, prompt: 'inspect ESH', sessionId: 'secret-list-session' };
const hidden = 'placeholder value';
const marker = '[REDACTED]';
const asText = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

describe('ESH receipt lists under credential names', () => {
  it.each([
    'password', 'db_password', 'passphrase', 'client_secret', 'authorization', 'api_key',
    'private_key', 'secret_access_key', 'access_token', 'refresh_token',
  ])('redacts every text in a list under %s at every depth and in JSON text', name => {
    const body = (value: string) => ({
      [name]: [value, value],
      data: { [name]: [[value, [value]], value], rows: [{ [name]: [value] }] },
      single: { [name]: value },
    });
    expect(envelope(body(hidden))).toEqual(body(marker));
    expect(envelope(asText(body(hidden)))).toEqual(body(marker));
  });

  it('keeps length, order, empty texts, null, numbers, booleans and empty lists', () => {
    const body = (value: string) => ({
      api_key: ['', value, null, 7, 0, true, false, [], ['', value]], password: [],
    });
    expect(envelope(body(hidden))).toEqual(body(marker));
    expect(envelope(asText(body(hidden)))).toEqual(body(marker));
  });

  it('judges an object by its own field names', () => {
    const body = (value: string) => ({
      password: [
        { password: value, label: 'ordinary', tags: ['first', ['second']] },
        [{ api_key: [value], note: 'kept' }],
        value,
      ],
      client_secret: { note: 'kept', tags: ['first'], password: [value] },
    });
    expect(envelope(body(hidden))).toEqual(body(marker));
    expect(envelope(asText(body(hidden)))).toEqual(body(marker));
  });

  it('keeps lists under names that do not end in a credential word', () => {
    const body = {
      ok: true, needs: ['shell.execute'], items: ['first', ['second']],
      password_hint: ['four words'], secret_key_id: ['first'],
    };
    expect(envelope(body)).toEqual(body);
    expect(envelope(asText(body))).toEqual(body);
  });

  it.each([false, true])('hides the texts in esh_verb and its event (MCP %s)', async mcp => {
    const receipt = (value: string) => ({
      ok: true, audit_id: 'audit-secret-list-1', password: [value, [value]],
      data: { rows: [{ authorization: [value], items: ['first'] }] },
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
    const events: AutonomyEvent[] = [];
    const unused = async () => { throw new Error('A read-only verb needs no ticket'); };
    const service = new EshAutonomy({
      connection, events: event => { events.push(event); }, prepare: unused, execute: unused,
    });
    const result = await service.verb({ verb: 'cat', args: {} }, context);
    const expected = {
      untrusted: true, audit_id: 'audit-secret-list-1', state: 'returned', receipt: receipt(marker),
    };
    expect(result).toEqual(expected);
    expect(events.filter(event => event.type === 'tool_result').map(event => event.result))
      .toEqual([expected]);
    expect(JSON.stringify([result, events])).not.toContain(hidden);
  });
});
