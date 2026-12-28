import { describe, expect, it } from 'vitest';
import { redactDeep } from '../src/code/tools/util.js';
import { ToolCache, TurnTools } from '../src/code/tools/runtime.js';
import type { ToolModule } from '../src/code/tools/types.js';

describe('redactDeep refresh token, passphrase and private key fields', () => {
  it.each([
    'refresh_token', 'refresh-token', 'refreshToken', 'REFRESH_TOKEN', 'google_refresh_token',
    'passphrase', 'Passphrase', 'key_passphrase',
    'private_key', 'private-key', 'privateKey', 'PRIVATE_KEY', 'service_private_key',
  ])('redacts a non-empty string under %s', name => {
    expect(redactDeep({ [name]: 'plain text' })).toEqual({ [name]: '[REDACTED]' });
  });

  it.each(['password', 'client_secret', 'authorization', 'api_key', 'access_token'])(
    'still redacts a non-empty string under %s', name => {
      expect(redactDeep({ [name]: 'plain text' })).toEqual({ [name]: '[REDACTED]' });
    });

  it('redacts at every depth and leaves the input unchanged', () => {
    const input = {
      accounts: [{ refresh_token: 'plain text', keys: [[{ private_key: 'plain text' }]] }],
      vault: { passphrase: 'plain text', label: 'ordinary' },
    };
    const before = structuredClone(input);

    expect(redactDeep(input)).toEqual({
      accounts: [{ refresh_token: '[REDACTED]', keys: [[{ private_key: '[REDACTED]' }]] }],
      vault: { passphrase: '[REDACTED]', label: 'ordinary' },
    });
    expect(input).toEqual(before);
  });

  it.each(['refresh_token', 'passphrase', 'private_key'])(
    'keeps empty text, other types and objects under %s', name => {
      for (const value of ['', 7, true, false, null, { type: 'string' }]) {
        expect(redactDeep({ [name]: value })).toEqual({ [name]: value });
      }
    });

  it('keeps fields that only begin with such a name, and ordinary fields', () => {
    const input = {
      refresh_token_expires_at: 'tomorrow',
      passphrase_hint: 'first pet',
      private_key_id: 'key 7',
      title: 'ordinary',
    };
    expect(redactDeep(input)).toEqual(input);
  });

  it('redacts the fields in a tool result and in its event', async () => {
    const module: ToolModule = {
      spec: { name: 'fixture', family: 'mcp', description: 'Fixture', cacheTtlMs: 0, params: {} },
      available: () => ({ available: true }),
      run: async () => ({
        refresh_token: 'plain text',
        items: [{ passphrase: 'plain text' }, { private_key: 'plain text' }],
        answer: 'kept',
      }),
    };
    const tools = new TurnTools(
      [module],
      { skillRoots: [], mcpAllow: [], crystal: false, now: () => 0 },
      new ToolCache(() => 0),
      { calls: 1, wallMs: 1000, resultChars: 1000 },
    );
    const expected = {
      refresh_token: '[REDACTED]',
      items: [{ passphrase: '[REDACTED]' }, { private_key: '[REDACTED]' }],
      answer: 'kept',
    };

    const outcome = await tools.execute({ action: 'tool', tool: 'fixture', args: {} });

    expect(outcome.result).toEqual(expected);
    expect(tools.events.filter(event => event.type === 'tool_result').map(event => event.result))
      .toEqual([expected]);
    expect(JSON.stringify({ outcome, events: tools.events })).not.toContain('plain text');
  });
});
