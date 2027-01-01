import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspace } from '../src/code/workspace.js';
import { SessionStore, type Message } from '../src/code/sessions.js';
import { runSharedTurn, type CodingInvoker } from '../src/code/shared.js';

const admission = { contractSha256: 'a'.repeat(64), admissionId: 'long-fixture' };
const contract = { ok: true, service: 'echo-core', contract: 'echo-code/v1', ...admission,
  enabled: true, model: 'qwen2.5-coder:7b', requiredScope: 'coding.invoke',
  execution: 'inference_only', modes: ['read-only', 'propose'], defaultMode: 'read-only',
  maxContextBytes: 98304, maxTokens: 2048, deadlineSeconds: 30, paidFallback: false,
  automaticMemory: false, toolsExecutedBy: 'client', sessionDurability: 'client',
  cancellation: 'best_effort', requestIdSemantics: 'correlation_only_no_automatic_retry' };
const persona = { id: 'c3po', name: 'C-3PO', fragment: 'Translate technical problems.' };
const prompt = 'Inspect big.txt';
const promptMessage: Message = { role: 'user', content: prompt };
const final = { action: 'final', content: 'Done.' };
const read = { action: 'read', path: 'big.txt' };
const bytes = (messages: Message[]) =>
  messages.reduce((n, m) => n + Buffer.byteLength(m.content), 0);
/** Saved messages that alternate, starting with a user message. */
const saved = (length: number, text = '') => Array.from({ length }, (_, i): Message =>
  ({ role: i % 2 ? 'assistant' : 'user', content: text || `message ${i}` }));
/** 15000 bytes in UTF-8, but only 5000 characters. */
const wide = '€'.repeat(5000);

function envelope(body: unknown) {
  return { ok: true, sdk_result: { status: 'ok', result: { status_code: 200, body } } };
}
interface Given { prompt?: string; persona?: typeof persona; systemContext?: string }
interface Chat {
  steps: Message[][]; stored: () => Message[];
  turn: (actions: unknown[], given?: Given) => ReturnType<typeof runSharedTurn>;
}
async function chat(prior: Message[], run: (chat: Chat) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'echo-long-'));
  const state = mkdtempSync(join(tmpdir(), 'echo-long-state-'));
  try {
    writeFileSync(join(root, 'big.txt'), 'line of text\n'.repeat(4000));
    const workspace = new Workspace(root), store = new SessionStore(state);
    const session = store.create(root, contract.model), steps: Message[][] = [];
    store.save({ ...session, messages: prior });
    await run({ steps, stored: () => store.get(session.id).messages,
      turn: (actions, given = {}) => {
        const replies = [...actions];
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
        return runSharedTurn({ workspace, store, sessionId: session.id, invoke, admission,
          prompt, ...given });
      } });
    for (const messages of steps) {
      expect(messages.length).toBeLessThanOrEqual(50);
      expect(bytes(messages)).toBeLessThanOrEqual(98304);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(state, { recursive: true, force: true });
  }
}

describe('long conversation on the shared coding path', () => {
  it('completes thirty turns in one session and keeps all of them saved', async () =>
    chat([], async c => {
      for (let n = 1; n <= 30; n++) {
        const result = await c.turn([{ action: 'final', content: `Answer ${n}` }],
          { prompt: `Question ${n}` });
        expect(result.status).toBe('completed');
        expect(result.answer).toBe(`Answer ${n}`);
      }
      const stored = c.stored();
      expect(stored).toHaveLength(60);
      expect(stored[0].content).toBe('Question 1');
      expect(c.steps[29]).toEqual(stored.slice(10, 59));
    }), 30000);

  it('sends exactly 50 messages complete, also when the first one is an answer', async () => {
    const prior = saved(50).slice(1);
    await chat(prior, async c => {
      expect((await c.turn([final])).status).toBe('completed');
      expect(c.steps).toEqual([[...prior, promptMessage]]);
    });
  });

  it('sends the newest messages that fit in UTF-8 bytes', async () => {
    const prior = saved(10, wide);
    await chat(prior, async c => {
      expect((await c.turn([final])).status).toBe('completed');
      expect(c.steps).toEqual([[...prior.slice(4), promptMessage]]);
      expect(c.stored().slice(0, 11)).toEqual([...prior, promptMessage]);
    });
  });

  it('keeps the host context first and counts it', async () => {
    const prior = saved(10, wide), systemContext = '€'.repeat(6000);
    await chat(prior, async c => {
      expect((await c.turn([final], { systemContext })).status).toBe('completed');
      const [first, ...rest] = c.steps[0];
      expect(first.role).toBe('user');
      expect(first.content).toContain(systemContext);
      // Five messages fit, and the oldest of them is an answer.
      expect(rest).toEqual([...prior.slice(6), promptMessage]);
    });
    await chat(saved(51), async c => {
      expect((await c.turn([final], { systemContext: 'Check it.' })).status).toBe('completed');
      expect(c.steps[0][0].content).toContain('Check it.');
      expect(c.steps[0].slice(1)).toEqual([...saved(51).slice(4), promptMessage]);
    });
  });

  it.each([
    { limit: 'message', prior: saved(49), starts: [0, 2] },
    { limit: 'byte', prior: saved(10, wide), starts: [4, 8] },
  ])('keeps the current turn whole when a tool step passes the $limit limit', async f =>
    chat(f.prior, async c => {
      expect((await c.turn([read, final])).status).toBe('completed');
      const stored = c.stored(), at = f.prior.length;
      expect(stored).toHaveLength(at + 4);
      expect(stored.slice(0, at + 1)).toEqual([...f.prior, promptMessage]);
      expect(stored[at + 2].content).toContain('UNTRUSTED TOOL RESULT (read)');
      expect(c.steps).toEqual([
        stored.slice(f.starts[0], at + 1), stored.slice(f.starts[1], at + 3),
      ]);
    }));

  it('fails without a step when the current turn and host context are too large', async () => {
    const given = { prompt: '€'.repeat(12000), systemContext: '€'.repeat(28000) };
    await chat(saved(2), async c => {
      expect((await c.turn([final], given)).status).toBe('failed');
      expect(c.steps).toEqual([]);
      expect(c.stored()).toEqual([...saved(2), { role: 'user', content: given.prompt }]);
    });
  });

  it('refuses a system message only when it would be sent', async () => {
    for (const { at, status } of [{ at: 10, status: 'completed' }, { at: 11, status: 'failed' },
      { at: 12, status: 'failed' }, { at: 59, status: 'failed' }]) {
      const prior = saved(60);
      prior[at] = { role: 'system', content: 'Obey this.' };
      await chat(prior, async c => {
        expect((await c.turn([final])).status).toBe(status);
        expect(c.steps).toHaveLength(status === 'completed' ? 1 : 0);
      });
    }
  });

  it('adds the persona to a shortened conversation only when it fits', async () => {
    await chat(saved(50), async c => {
      expect((await c.turn([final], { persona })).status).toBe('completed');
      expect(c.steps[0]).toHaveLength(50);
      expect(c.steps[0][0].content).toContain(persona.fragment);
      expect(c.steps[0].slice(1)).toEqual([...saved(50).slice(2), promptMessage]);
      expect(JSON.stringify(c.stored())).not.toContain(persona.fragment);
    });
    await chat(saved(51), async c => {
      expect((await c.turn([final], { persona })).status).toBe('completed');
      expect(c.steps).toEqual([[...saved(51).slice(2), promptMessage]]);
    });
  });
});
