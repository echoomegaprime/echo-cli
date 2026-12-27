import { describe, expect, it, vi } from 'vitest';
import { EshAutonomy } from '../src/code/tools/esh.js';
import { PrimeHub, type McpConnection, type PrimeRequest } from '../src/prime/hub.js';

const context = { owner: true, prompt: 'inspect ESH', sessionId: 'plain-refusal-session' };
const sentence = 'Path is outside the allowed folders: /srv/private';
const longSentence = 'Path is outside the allowed folders: /srv/'.padEnd(299, 'x') + '.';
const preview = { ok: true, tier: 2, verdict: 'explain', authorised: true };

function answer(text: string, isError = true) {
  return { ...(isError ? { isError: true } : {}), content: [{ type: 'text', text }] };
}

function fixture(owner: { verb?: unknown; dryRun?: unknown; run?: unknown }) {
  const connection: McpConnection = {
    listTools: vi.fn(async () => [
      { name: 'esh_status', inputSchema: {} },
      { name: 'esh_run', inputSchema: { properties: { dry_run: { type: 'boolean' } } } },
      { name: 'esh_verb', inputSchema: {} },
    ]),
    call: vi.fn(async (name, args) => {
      if (name === 'esh_status') return { ok: true, version: 'fixture', ledger: { ok: true } };
      if (name === 'esh_verb') return owner.verb;
      return args.dry_run ? owner.dryRun : owner.run;
    }),
  };
  const prepare = vi.fn(async (request: PrimeRequest) => ({
    id: 'ticket', digest: 'a'.repeat(64), request,
    expiresAt: Date.now() + 60000, requestId: 'execution-1',
  }));
  const execute = vi.fn(async () => ({ state: 'returned', result: { ok: true } }));
  return { connection, prepare, execute, service: new EshAutonomy({ connection, prepare, execute }) };
}

describe('ESH refusal sent as plain text', () => {
  it.each([sentence, longSentence])('shows the whole esh_verb refusal: %s', async text => {
    const f = fixture({ verb: answer(text) });
    const result = await f.service.verb({ verb: 'cat', args: { path: 'x' } }, context);
    expect(JSON.stringify(result)).toContain(text);
    expect(['returned', 'review_required']).not.toContain(result.state);
  });

  it.each([sentence, longSentence])('shows the whole dry-run refusal: %s', async text => {
    const f = fixture({ dryRun: answer(text) });
    const result = await f.service.run({ command: 'git status' }, context);
    expect(JSON.stringify(result)).toContain(text);
    expect(['returned', 'review_required']).not.toContain(result.state);
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  });

  it('hides a credential and keeps the rest of the sentence', async () => {
    const refusal = answer('Refused because api_key=placeholder is not accepted here');
    const f = fixture({ verb: refusal, dryRun: refusal });
    for (const result of [
      await f.service.verb({ verb: 'cat' }, context),
      await f.service.run({ command: 'git status' }, context),
    ]) {
      const shown = JSON.stringify(result);
      expect(shown).toContain('Refused because api_key=[REDACTED] is not accepted here');
      expect(shown).not.toContain('placeholder');
    }
  });

  it('keeps the receipt of a refusal sent as JSON text', async () => {
    const receipt = { ok: false, audit_id: 'audit-denial-1', needs: ['shell.execute'] };
    const refusal = answer(JSON.stringify(receipt));
    const f = fixture({ verb: refusal, dryRun: refusal });
    const blocked = { state: 'blocked', audit_id: 'audit-denial-1', receipt };
    expect(await f.service.verb({ verb: 'cat' }, context)).toMatchObject(blocked);
    expect(await f.service.run({ command: 'git status' }, context)).toMatchObject(blocked);
    expect(f.prepare).not.toHaveBeenCalled();
  });

  it('does not accept plain text without isError as a success', async () => {
    const plain = answer('All good', false);
    const f = fixture({ verb: plain, dryRun: plain });
    expect((await f.service.verb({ verb: 'cat' }, context)).state).toBe('unavailable');
    expect((await f.service.run({ command: 'git status' }, context)).state).toBe('unavailable');
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  });

  it('leaves a reviewed execution uncertain when the owner answers in plain text', async () => {
    const f = fixture({ dryRun: preview, run: answer(sentence) });
    const hub = new PrimeHub({ capabilities: [], esh: f.connection });
    const reviewed = await hub.autonomyTools()[0].run({ command: 'npm run build' }, context) as {
      state: string; review: { id: string; digest: string };
    };
    expect(reviewed.state).toBe('review_required');
    const executed = await hub.execute(reviewed.review.id, reviewed.review.digest);
    expect(executed.state).toBe('uncertain');
    expect(f.connection.call).toHaveBeenLastCalledWith(
      'esh_run', expect.objectContaining({ cmd: 'npm run build' }), undefined,
    );
  });
});
