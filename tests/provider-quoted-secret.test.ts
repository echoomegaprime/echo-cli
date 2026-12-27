import { describe, expect, it } from 'vitest';
import { CliModel, type Runner } from '../src/code/providers.js';

const messages = [{ role: 'user' as const, content: 'Answer the question.' }];
const fakeSecret = () => 'sk-' + 'a'.repeat(16);
function runnerFor(reply: string): Runner {
  return async () => ({
    code: 0,
    stdout: JSON.stringify({ is_error: false, result: reply, modelUsage: { claude: { outputTokens: 1 } } }),
    stderr: '',
    timedOut: false,
  });
}

describe('CLI provider action redaction', () => {
  it('parses quoted password values before redacting them', async () => {
    const secret = fakeSecret();
    const reply = JSON.stringify({ action: 'final', content: `before password="${secret}" after` });
    await expect(new CliModel('claude', { runner: runnerFor(reply) }).next(messages)).resolves.toEqual({
      action: 'final', content: 'before password="[REDACTED]" after',
    });
  });

  it('redacts unquoted passwords and sk tokens while keeping the rest of the answer', async () => {
    const secret = fakeSecret();
    const reply = JSON.stringify({ action: 'final', content: `password=plain-value then ${secret} and after` });
    const result = await new CliModel('claude', { runner: runnerFor(reply) }).next(messages);
    expect(result).toEqual({ action: 'final', content: 'password=[REDACTED] then [REDACTED] and after' });
  });

  it('returns quoted text unchanged when it contains no secret', async () => {
    const reply = JSON.stringify({ action: 'final', content: 'Use the quoted value "ordinary text" here.' });
    await expect(new CliModel('claude', { runner: runnerFor(reply) }).next(messages)).resolves.toEqual({
      action: 'final', content: 'Use the quoted value "ordinary text" here.',
    });
  });

  it('rejects prose without a JSON action', async () => {
    await expect(new CliModel('claude', { runner: runnerFor('This is only prose.') }).next(messages)).rejects.toThrow(/invalid action/);
  });
});
