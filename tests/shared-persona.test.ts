import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspace } from '../src/code/workspace.js';
import { SessionStore, type Message } from '../src/code/sessions.js';
import { runSharedTurn, type CodingInvoker } from '../src/code/shared.js';

const admission = { contractSha256: 'a'.repeat(64), admissionId: 'persona-fixture' };
const contract = { ok: true, service: 'echo-core', contract: 'echo-code/v1', ...admission,
  enabled: true, model: 'qwen2.5-coder:7b', requiredScope: 'coding.invoke',
  execution: 'inference_only', modes: ['read-only', 'propose'], defaultMode: 'read-only',
  maxContextBytes: 98304, maxTokens: 2048, deadlineSeconds: 30, paidFallback: false,
  automaticMemory: false, toolsExecutedBy: 'client', sessionDurability: 'client',
  cancellation: 'best_effort', requestIdSemantics: 'correlation_only_no_automatic_retry' };
const persona = { id: 'c3po', name: 'C-3PO', fragment: 'Translate très technical problems.' };
const systemContext = 'Role method: check the evidence first.';
const contextMessage: Message = { role: 'user', content: 'Host-supplied role method and ' +
  'untrusted continuity records; no new tools or authority:\n' + systemContext };
const prompt = 'Inspect a.ts';
const promptMessage: Message = { role: 'user', content: prompt };
const final = { action: 'final', content: 'Done.' };
const bytes = (messages: Message[]) =>
  messages.reduce((n, m) => n + Buffer.byteLength(m.content), 0);

function envelope(body: unknown) {
  return { ok: true, sdk_result: { status: 'ok', result: { status_code: 200, body } } };
}
interface Setup {
  given?: { persona?: typeof persona; systemContext?: string };
  prior?: Message[]; actions?: unknown[];
}
async function turn({ given = {}, prior = [], actions = [final] }: Setup) {
  const root = mkdtempSync(join(tmpdir(), 'echo-persona-'));
  const state = mkdtempSync(join(tmpdir(), 'echo-persona-state-'));
  try {
    writeFileSync(join(root, 'a.ts'), 'export const value = 1;\n');
    const workspace = new Workspace(root), store = new SessionStore(state);
    const session = store.create(root, contract.model);
    store.save({ ...session, messages: prior });
    const steps: Message[][] = [], replies = [...actions];
    const invoke: CodingInvoker = async ({ capability, params: p }) => {
      if (capability === 'echo.core.coding.contract') return envelope(contract);
      steps.push(p.messages as Message[]);
      return envelope({ ok: true, service: 'echo-core', contract: 'echo-code/v1',
        contractSha256: admission.contractSha256, model: contract.model,
        sessionId: p.sessionId, requestId: p.requestId, workspaceId: p.workspaceId,
        mode: p.mode, action: replies.shift(), execution: 'inference_only',
        sourceWritten: false, memoryWritten: false,
        answerVerification: 'unverified_model_text' });
    };
    const result = await runSharedTurn({ workspace, store, sessionId: session.id, invoke,
      admission, prompt, ...given });
    return { result, steps, stored: store.get(session.id).messages };
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(state, { recursive: true, force: true });
  }
}

describe('persona on the shared coding path', () => {
  it('sends the persona as one leading user message on every step', async () => {
    const actions = [{ action: 'read', path: 'a.ts' }, final];
    const { result, steps, stored } = await turn({ given: { persona }, actions });
    expect(result.status).toBe('completed');
    expect(result.persona).toEqual({ id: persona.id, name: persona.name });
    expect(steps).toHaveLength(2);
    for (const messages of steps) {
      expect(messages.every(m => m.role !== 'system')).toBe(true);
      expect(messages[0].role).toBe('user');
      expect(messages[0].content).toContain(persona.fragment);
      expect(messages.filter(m => m.content.includes(persona.fragment))).toHaveLength(1);
    }
    expect(steps[0]).toHaveLength(2);
    expect(steps[0][1]).toEqual(promptMessage);
    expect(steps[1].slice(1)).toEqual(stored.slice(0, 3));
    expect(JSON.stringify(stored)).not.toContain(persona.fragment);
  });

  it('puts the persona and the host context in the same leading message', async () => {
    const { result, steps, stored } = await turn({ given: { persona, systemContext } });
    expect(result.status).toBe('completed');
    expect(steps[0]).toHaveLength(2);
    expect(steps[0][0].role).toBe('user');
    expect(steps[0][0].content).toContain(persona.fragment);
    expect(steps[0][0].content).toContain(contextMessage.content);
    expect(steps[0][1]).toEqual(promptMessage);
    expect(JSON.stringify(stored)).not.toContain(persona.fragment);
  });

  it('leaves the messages unchanged when no persona is given', async () => {
    const prior: Message[] = [{ role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi' }];
    const context = await turn({ given: { systemContext }, prior });
    expect(context.steps).toEqual([[contextMessage, ...prior, promptMessage]]);
    const plain = await turn({ prior });
    expect(plain.steps).toEqual([[...prior, promptMessage]]);
    expect(plain.result.persona).toBeUndefined();
  });

  it('leaves the persona out only when it would pass 50 messages', async () => {
    const prior = Array.from({ length: 49 }, (_, i): Message =>
      ({ role: i % 2 ? 'assistant' : 'user', content: `turn ${i}` }));
    const fits = await turn({ given: { persona }, prior: prior.slice(1) });
    expect(fits.result.status).toBe('completed');
    expect(fits.steps[0]).toHaveLength(50);
    expect(fits.steps[0][0].content).toContain(persona.fragment);
    const full = await turn({ given: { persona }, prior });
    expect(full.result.status).toBe('completed');
    expect(full.result.persona).toEqual({ id: persona.id, name: persona.name });
    expect(full.steps).toEqual([[...prior, promptMessage]]);
  });

  it.each([
    { name: 'alone', given: { persona }, kept: [] as Message[] },
    { name: 'with host context', given: { persona, systemContext }, kept: [contextMessage] },
  ])('leaves the persona $name out only when it would pass 98304 bytes', async c => {
    const room = 98304 - bytes((await turn({ given: c.given })).steps[0]);
    const fits = await turn({ given: c.given,
      prior: [{ role: 'user', content: 'x'.repeat(room) }] });
    expect(fits.result.status).toBe('completed');
    expect(bytes(fits.steps[0])).toBe(98304);
    expect(fits.steps[0][0].content).toContain(persona.fragment);
    const prior: Message[] = [{ role: 'user', content: 'x'.repeat(room + 1) }];
    const full = await turn({ given: c.given, prior });
    expect(full.result.status).toBe('completed');
    expect(full.steps).toEqual([[...c.kept, ...prior, promptMessage]]);
  });
});
