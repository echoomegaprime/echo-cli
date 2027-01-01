import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspace } from '../src/code/workspace.js';
import { SessionStore } from '../src/code/sessions.js';
import { runSharedTurn, type CodingInvoker } from '../src/code/shared.js';

const admission = { contractSha256: 'a'.repeat(64), admissionId: 'proposal-fixture' };
const contract = { ok: true, service: 'echo-core', contract: 'echo-code/v1', ...admission,
  enabled: true, model: 'qwen2.5-coder:7b', requiredScope: 'coding.invoke',
  execution: 'inference_only', modes: ['read-only', 'propose'], defaultMode: 'read-only',
  maxContextBytes: 98304, maxTokens: 2048, deadlineSeconds: 30, paidFallback: false,
  automaticMemory: false, toolsExecutedBy: 'client', sessionDurability: 'client',
  cancellation: 'best_effort', requestIdSemantics: 'correlation_only_no_automatic_retry' };
const original = 'export const count = 1;\n';
const hidden = ['sample-' + 'x'.repeat(8), 'y'.repeat(8)];
const assignment = `password = "${hidden.join(' ')}"`;
const final = { action: 'final', content: 'Finished.' };
const roots: string[] = [];

afterEach(() => {
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }));
});

function envelope(body: unknown) {
  return { ok: true, sdk_result: { status: 'ok', result: { status_code: 200, body } } };
}
async function turn(actions: unknown[]) {
  const root = mkdtempSync(join(tmpdir(), 'echo-shared-proposal-'));
  roots.push(root);
  const project = join(root, 'project');
  mkdirSync(project);
  writeFileSync(join(project, 'a.ts'), original);
  const workspace = new Workspace(project), store = new SessionStore(join(root, 'sessions'));
  const sessionId = store.create(project, contract.model).id;
  const replies = [...actions];
  const invoke: CodingInvoker = async ({ capability, params: p }) => {
    if (capability === 'echo.core.coding.contract') return envelope(contract);
    return envelope({ ok: true, service: 'echo-core', contract: 'echo-code/v1',
      contractSha256: admission.contractSha256, model: contract.model,
      sessionId: p.sessionId, requestId: p.requestId, workspaceId: p.workspaceId,
      mode: p.mode, action: replies.shift(), execution: 'inference_only',
      sourceWritten: false, memoryWritten: false,
      answerVerification: 'unverified_model_text' });
  };
  const result = await runSharedTurn({ workspace, store, sessionId, invoke, admission,
    mode: 'propose', prompt: 'Change the project' });
  return { project, result, saved: store.get(sessionId) };
}

describe('credentials in proposals on the shared coding path', () => {
  it.each([
    { name: 'a new file', path: 'new.ts', before: [] },
    { name: 'a file read in this turn', path: 'a.ts', before: [{ action: 'read', path: 'a.ts' }] },
  ])('refuses a credential in $name', async ({ path, before }) => {
    const content = `export const ${assignment};\n`;
    const { project, result, saved } = await turn(
      [...before, { action: 'propose', path, content }, final]);
    expect(result.status).not.toBe('pending_approval');
    expect(result.pending).toBe(0);
    expect(result.evidence).toHaveLength(before.length);
    expect(saved.proposals).toEqual([]);
    expect(existsSync(join(project, 'new.ts'))).toBe(false);
    expect(readFileSync(join(project, 'a.ts'), 'utf8')).toBe(original);
    for (const word of hidden) expect(JSON.stringify({ result, saved })).not.toContain(word);
  });

  it.each([
    { name: 'a new file', path: 'new.ts', before: [] },
    { name: 'a file read in this turn', path: 'a.ts', before: [{ action: 'read', path: 'a.ts' }] },
  ])('stages ordinary content for $name unchanged', async ({ path, before }) => {
    const content = 'export const count = 2;\n// "quoted" text\n';
    const { result, saved } = await turn([...before, { action: 'propose', path, content }]);
    expect(result.status).toBe('pending_approval');
    expect(result.pending).toBe(1);
    expect(saved.proposals.map(p => p.after)).toEqual([content]);
  });

  it('still redacts a credential in a final answer', async () => {
    const { result, saved } = await turn(
      [{ action: 'final', content: `The file sets ${assignment}.` }]);
    expect(result.status).toBe('completed');
    expect(result.answer).toContain('[REDACTED]');
    for (const word of hidden) expect(JSON.stringify({ result, saved })).not.toContain(word);
  });
});
