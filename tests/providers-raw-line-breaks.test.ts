import { describe, expect, it } from 'vitest';
import { CliModel, type ProviderId, type Runner } from '../src/code/providers.js';
import type { Message } from '../src/code/sessions.js';

const messages: Message[] = [{ role: 'user', content: 'hello' }];
const STDOUT: Record<ProviderId, (text: string) => string> = {
  claude: text => JSON.stringify({ is_error: false, result: text, modelUsage: {} }),
  gpt: text => JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }),
  grok: text => JSON.stringify({ text, modelUsage: {} }),
  argon: text => JSON.stringify({ status: 'SUCCESS', response: text }),
};
function ask(reply: string, provider: ProviderId = 'claude') {
  const stdout = STDOUT[provider](reply);
  const runner: Runner = async () => ({ code: 0, stdout, stderr: '', timedOut: false });
  return new CliModel(provider, { runner }).next(messages);
}
const REAL: Record<string, string> = { n: '\n', r: '\r', t: '\t' };
/** JSON text whose strings hold real line breaks and tabs; every other escape stays. */
const rawJson = (value: unknown) => JSON.stringify(value)
  .replace(/\\(.)/g, (escape: string, letter: string) => REAL[letter] ?? escape);

const text = 'one\ntwo\r\n\tthree "quoted" C:\\new\\table { open } } end\n';
const actions = [
  { action: 'final', content: text },
  { action: 'propose', path: 'notes.md', content: text },
  { action: 'search', query: text },
  { action: 'tool', tool: 'save_note', args: { action: 'final', content: text, list: [text] } },
];

describe('provider actions with real line breaks in their strings', () => {
  for (const provider of Object.keys(STDOUT) as ProviderId[]) {
    for (const action of actions) {
      it(`${provider}: returns the ${action.action} action with its text unchanged`, async () => {
        const reply = rawJson(action);
        expect(() => JSON.parse(reply)).toThrow();
        await expect(ask(reply, provider)).resolves.toEqual(action);
        await expect(ask(JSON.stringify(action), provider)).resolves.toEqual(action);
      });
    }
  }

  it('finds the action between other text', async () => {
    for (const action of actions) {
      const reply = `Use { or {x} "here":\n\`\`\`json\n${rawJson(action)}\n\`\`\`\nAfter { "prose" }`;
      await expect(ask(reply)).resolves.toEqual(action);
    }
  });

  it('hides a credential as in the same answer with escaped line breaks', async () => {
    const action = { action: 'final', content: 'First\npassword=plain-value\n\tLast' };
    const result = await ask(rawJson(action));
    expect(result).toEqual(await ask(JSON.stringify(action)));
    expect(JSON.stringify(result)).not.toContain('plain-value');
    expect(JSON.stringify(result)).toContain('[REDACTED]');
  });

  it('rejects a reply without a complete action object', async () => {
    const nested = rawJson({ action: 'final', content: 'one\ntwo' });
    for (const reply of [
      'The file has\ntwo lines.',
      '{"action":"final","content":"one\ntwo',
      '{"action":"propose","path":"a.ts","content":"if (a) {\n\tb();\n}\n',
      `{"action":"tool","tool":"save_note","args":${nested},"note":"cut\noff`,
    ]) await expect(ask(reply)).rejects.toThrow(/invalid action/i);
  });
});
