import { describe, expect, it, vi } from 'vitest';
import { PrimeHub, type McpConnection } from '../src/prime/hub.js';

const context = { owner: true, prompt: 'inspect ESH', sessionId: 'quoted-secret-session' };
const quoted = 'password="quoted-secret"; after=kept';
const unquoted = 'api_key=plain-secret; after=kept';

function fixture(mcp: boolean, output: string) {
  const receipt = { ok: true, audit_id: 'audit-receipt-1', exit: 0, stdout: output };
  const asTransport = (value: unknown) => mcp ? { content: [{ type: 'text', text: JSON.stringify(value) }] } : value;
  const connection: McpConnection = {
    listTools: vi.fn(async () => [
      { name: 'esh_status', inputSchema: {} },
      { name: 'esh_run', inputSchema: { properties: { dry_run: { type: 'boolean' } } } },
      { name: 'esh_verb', inputSchema: {} },
    ]),
    call: vi.fn(async (name, args) => {
      if (name === 'esh_status') return { ok: true, version: 'fixture', ledger: { ok: true } };
      if (name === 'esh_run' && args.dry_run) return { ok: true, tier: 0, verdict: 'explain', authorised: true };
      if (name === 'esh_run') return asTransport(receipt);
      return asTransport({ ...receipt, stdout: output });
    }),
  };
  return { connection, hub: new PrimeHub({ capabilities: [], esh: connection }) };
}

describe('ESH receipt redaction', () => {
  it.each([false, true])('preserves an automatically allowed esh_run receipt from %s transport', async mcp => {
    const { hub } = fixture(mcp, quoted);
    const result = await hub.autonomyTools()[0].run({ command: 'cat config' }, context) as Record<string, unknown>;
    expect(result).toMatchObject({ state: 'returned', audit_id: 'audit-receipt-1', receipt: { exit: 0 } });
    expect((result.receipt as Record<string, unknown>).stdout).toBe('password="[REDACTED]"; after=kept');
    expect(JSON.stringify(result)).not.toContain('quoted-secret');
  });

  it.each([false, true])('preserves a read-only esh_verb receipt from %s transport', async mcp => {
    const { hub } = fixture(mcp, quoted);
    const result = await hub.autonomyTools()[1].run({ verb: 'cat', args: { path: 'config' } }, context) as Record<string, unknown>;
    expect(result).toMatchObject({ state: 'returned', audit_id: 'audit-receipt-1', receipt: { exit: 0 } });
    expect((result.receipt as Record<string, unknown>).stdout).toBe('password="[REDACTED]"; after=kept');
    expect(JSON.stringify(result)).not.toContain('quoted-secret');
  });

  it('keeps unquoted redaction and ordinary output behavior', async () => {
    const secret = fixture(false, unquoted);
    const secretResult = await secret.hub.autonomyTools()[1].run({ verb: 'cat' }, context) as Record<string, unknown>;
    expect((secretResult.receipt as Record<string, unknown>).stdout).toBe('api_key=[REDACTED]; after=kept');

    const ordinary = fixture(false, 'ordinary output; after=kept');
    const ordinaryResult = await ordinary.hub.autonomyTools()[1].run({ verb: 'cat' }, context) as Record<string, unknown>;
    expect((ordinaryResult.receipt as Record<string, unknown>).stdout).toBe('ordinary output; after=kept');
  });
});
