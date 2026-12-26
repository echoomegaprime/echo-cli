import { describe, expect, it } from 'vitest';
import { CliModel, type Runner, type RunResult } from '../src/code/providers.js';

const messages = [{ role: 'user' as const, content: 'hello' }];
const result = (text: string): RunResult => ({ code: 0, stdout: JSON.stringify({ is_error: false, result: text, modelUsage: {} }), stderr: '', timedOut: false });
const runnerFor = (text: string): Runner => async () => result(text);

describe('provider actions with fenced content', () => {
  it('keeps a final action whose content contains braces and a code fence', async () => {
    const content = 'Here is the file:\n```ts\nconst value = { ready: true };\n```';
    await expect(new CliModel('claude', { runner: runnerFor(JSON.stringify({ action: 'final', content })) }).next(messages))
      .resolves.toEqual({ action: 'final', content });
  });

  it('keeps a final action whose fenced content has no braces', async () => {
    const content = '```text\nplain text only\n```';
    await expect(new CliModel('claude', { runner: runnerFor(JSON.stringify({ action: 'final', content })) }).next(messages))
      .resolves.toEqual({ action: 'final', content });
  });

  it('keeps a propose action with multiple fenced code blocks', async () => {
    const content = 'first\n```js\nconst a = {};\n```\nsecond\n```json\n{"ok":true}\n```';
    await expect(new CliModel('claude', { runner: runnerFor(JSON.stringify({ action: 'propose', path: 'notes.md', content })) }).next(messages))
      .resolves.toEqual({ action: 'propose', path: 'notes.md', content });
  });

  it('accepts an action inside an outer JSON fence', async () => {
    const content = '```md\n```js\nconst value = { ready: true };\n```\n```';
    const reply = '```json\n' + JSON.stringify({ action: 'final', content }) + '\n```\nAfter { prose }';
    await expect(new CliModel('claude', { runner: runnerFor(reply) }).next(messages))
      .resolves.toEqual({ action: 'final', content });
  });

  it('accepts a simple fenced action with prose around it', async () => {
    const reply = 'Before the action.\n```json\n{"action":"final","content":"done"}\n```\nAfter { prose }';
    await expect(new CliModel('claude', { runner: runnerFor(reply) }).next(messages))
      .resolves.toEqual({ action: 'final', content: 'done' });
  });

  it('rejects prose and redacts secrets in returned fenced actions', async () => {
    await expect(new CliModel('claude', { runner: runnerFor('No JSON action here') }).next(messages))
      .rejects.toThrow(/invalid action/i);
    const content = '```sh\necho api_key=fixture\n```';
    const action = await new CliModel('claude', { runner: runnerFor(JSON.stringify({ action: 'final', content })) }).next(messages);
    expect(JSON.stringify(action)).not.toContain('api_key=fixture');
    expect(JSON.stringify(action)).toContain('[REDACTED]');
  });
});
