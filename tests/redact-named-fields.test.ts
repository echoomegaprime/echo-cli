import { describe, expect, it } from 'vitest';
import { redactDeep } from '../src/code/tools/util.js';
import { ToolCache, TurnTools } from '../src/code/tools/runtime.js';
import type { ToolModule } from '../src/code/tools/types.js';

describe('redactDeep named fields', () => {
  it('redacts non-empty strings under secret field names at every depth', () => {
    const input = {
      Password: 'plain text',
      client_secret: 'quoted text',
      nested: [{ AUTHORIZATION: 'Bearer plain text' }, { apiKey: 'text with spaces' }],
      access_token: 'scheme value',
      access_token_extra: 'ordinary value',
    };

    expect(redactDeep(input)).toEqual({
      Password: '[REDACTED]',
      client_secret: '[REDACTED]',
      nested: [{ AUTHORIZATION: '[REDACTED]' }, { apiKey: '[REDACTED]' }],
      access_token: '[REDACTED]',
      access_token_extra: 'ordinary value',
    });
    expect(input.Password).toBe('plain text');
  });

  it('keeps non-string named values and ordinary fields unchanged in order', () => {
    const input = {
      first: 'ordinary',
      password: false,
      secret: null,
      api_key: 7,
      schema_secret: { type: 'string' },
      empty_password: '',
    };

    const result = redactDeep(input) as Record<string, unknown>;
    expect(result).toEqual(input);
    expect(Object.keys(result)).toEqual(Object.keys(input));
    expect(result).not.toBe(input);
    expect(result.schema_secret).not.toBe(input.schema_secret);
  });

  it('redacts tool results before returning them or emitting events', async () => {
    const module: ToolModule = {
      spec: { name: 'fixture', family: 'web', description: 'Fixture', cacheTtlMs: 0, params: {} },
      available: () => ({ available: true }),
      run: async () => ({ password: 'plain text', answer: 'kept' }),
    };
    const tools = new TurnTools(
      [module],
      { skillRoots: [], mcpAllow: [], crystal: false, now: () => 0 },
      new ToolCache(() => 0),
      { calls: 1, wallMs: 1000, resultChars: 1000 },
    );

    const outcome = await tools.execute({ action: 'tool', tool: 'fixture', args: {} });

    expect(outcome.result).toEqual({ password: '[REDACTED]', answer: 'kept' });
    expect(tools.events.filter(event => event.type === 'tool_result')[0].result)
      .toEqual({ password: '[REDACTED]', answer: 'kept' });
    expect(JSON.stringify({ outcome, events: tools.events })).not.toContain('plain text');
  });
});
