import { describe, expect, it } from 'vitest';
import { redactDeep } from '../src/code/tools/util.js';
import { ToolCache, TurnTools } from '../src/code/tools/runtime.js';
import type { ToolModule } from '../src/code/tools/types.js';

const hidden = 'plain text';
const marker = '[REDACTED]';

describe('redactDeep lists under credential names', () => {
  it.each([
    'password', 'passphrase', 'client_secret', 'Authorization', 'api_key', 'private_key',
    'secret_key', 'access_token', 'refresh_token',
  ])('hides every text in a list under %s', name => {
    expect(redactDeep({ [name]: [hidden, `second ${hidden}`], label: 'ordinary' }))
      .toEqual({ [name]: [marker, marker], label: 'ordinary' });
  });

  it('hides texts in nested lists and below other fields', () => {
    expect(redactDeep({
      password: [[hidden, [hidden]], hidden],
      items: [{ headers: { Authorization: [hidden], Accept: ['text/plain'] } }],
    })).toEqual({
      password: [[marker, [marker]], marker],
      items: [{ headers: { Authorization: [marker], Accept: ['text/plain'] } }],
    });
  });

  it('keeps length, order, empty texts, null, numbers, booleans and empty lists', () => {
    expect(redactDeep({ api_key: ['', hidden, null, 7, 0, true, false, [], ['', hidden]] }))
      .toEqual({ api_key: ['', marker, null, 7, 0, true, false, [], ['', marker]] });
    expect(redactDeep({ api_key: [] })).toEqual({ api_key: [] });
  });

  it('treats an object in such a list by its own field names', () => {
    expect(redactDeep({
      password: [
        { password: hidden, label: 'ordinary', tags: ['first', ['second']] },
        [{ api_key: [hidden], note: 'kept' }],
        hidden,
      ],
    })).toEqual({
      password: [
        { password: marker, label: 'ordinary', tags: ['first', ['second']] },
        [{ api_key: [marker], note: 'kept' }],
        marker,
      ],
    });
  });

  it('keeps lists under ordinary and similar names', () => {
    const input = {
      items: ['first', ['second']], password_hint: ['four words'], secretary: ['ordinary'],
    };
    expect(redactDeep(input)).toEqual(input);
  });

  it('still treats single texts and direct objects as before and keeps the input', () => {
    const input = {
      password: hidden,
      secret: { note: 'kept', tags: ['first'], password: [hidden] },
      api_key: [hidden, [hidden]],
    };
    const before = structuredClone(input);

    expect(redactDeep(input)).toEqual({
      password: marker,
      secret: { note: 'kept', tags: ['first'], password: [marker] },
      api_key: [marker, [marker]],
    });
    expect(input).toEqual(before);
  });

  it('hides the texts in a tool result and in its event', async () => {
    const module: ToolModule = {
      spec: { name: 'fixture', family: 'mcp', description: 'Fixture', cacheTtlMs: 0, params: {} },
      available: () => ({ available: true }),
      run: async () => ({
        password: [hidden, [hidden]],
        items: [{ api_key: [hidden] }],
        answer: ['kept'],
      }),
    };
    const tools = new TurnTools(
      [module],
      { skillRoots: [], mcpAllow: [], crystal: false, now: () => 0 },
      new ToolCache(() => 0),
      { calls: 1, wallMs: 1000, resultChars: 1000 },
    );
    const expected = {
      password: [marker, [marker]],
      items: [{ api_key: [marker] }],
      answer: ['kept'],
    };

    const outcome = await tools.execute({ action: 'tool', tool: 'fixture', args: {} });

    expect(outcome.result).toEqual(expected);
    expect(tools.events.filter(event => event.type === 'tool_result').map(event => event.result))
      .toEqual([expected]);
    expect(JSON.stringify({ outcome, events: tools.events })).not.toContain(hidden);
  });
});
