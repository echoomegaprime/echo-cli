import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeAdapter, CliAdapter, CLI_SPECS, codexBinaryCandidates } from '../src/code/boardroom/adapters.js';
import type { CliSpec } from '../src/code/boardroom/adapters.js';
import { RoomEngine, ScriptedChair, extractLabeledLines, validateChairText, rankChairModels } from '../src/code/boardroom/engine.js';
import { boardroomCreateRoom, boardroomRunAndClose, boardroomSmoke, BOARDROOM_CAPABILITY } from '../src/code/boardroom/capability.js';
import { readTranscript } from '../src/code/boardroom/transcript.js';
import { discoverEshSeats } from '../src/code/boardroom/esh.js';
import type { Chair, ChairContext, ParticipantAdapter, SeatSpec, TurnRecord } from '../src/code/boardroom/types.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'boardroom-')); });

const seats = (over: Partial<SeatSpec>[] = []): SeatSpec[] => [
  { id: 'claude-1', cli: 'claude', role: 'proposer', ...over[0] },
  { id: 'codex-1', cli: 'codex', role: 'critic', ...over[1] },
  { id: 'qwen-1', cli: 'qwen', role: 'builder', ...over[2] },
];

function fakes(map: Record<string, { text?: string; present?: boolean }>): Map<string, ParticipantAdapter> {
  const m = new Map<string, ParticipantAdapter>();
  for (const s of seats()) {
    const spec = map[s.id] || {};
    m.set(s.id, new FakeAdapter(s.cli, () => spec.text || `${s.id} speaks as ${s.role}.`, spec.present !== false));
  }
  return m;
}

describe('boardroom adapters', () => {
  it('covers all eight CLI families', () => {
    expect(Object.keys(CLI_SPECS).sort()).toEqual(['claude', 'codex', 'copilot', 'gemini', 'grok', 'muse', 'opencode', 'qwen']);
    expect(CLI_SPECS.codex.argv('hi')[0]).toBe('exec');
    expect(CLI_SPECS.opencode.argv('hi')[0]).toBe('run');
    // codex detector must check npm shim locations, not just PATH names
    expect(CLI_SPECS.codex.binaries.length).toBeGreaterThan(1);
  });
});

describe('room engine', () => {
  it('round-robin board meeting completes with chair open/close and decisions', async () => {
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters: fakes({}), stateDir: dir, repoSha: 'abc123' });
    const result = await engine.run({ agenda: 'Ship the thing', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1 });
    expect(result.status).toBe('completed');
    expect(result.present).toEqual(['claude-1', 'codex-1', 'qwen-1']);
    expect(result.decisions.length).toBeGreaterThan(0);
    expect(result.actions.length).toBeGreaterThan(0);
    const records = readTranscript(result.transcriptJsonl);
    expect(records[0].kind).toBe('chair');
    expect(records.filter(r => r.kind === 'turn')).toHaveLength(3);
    expect(records.at(-1)?.kind).toBe('action');
    expect(existsSync(result.transcriptMd)).toBe(true);
    const session = JSON.parse(readFileSync(result.sessionRecord, 'utf8'));
    expect(session.commit).toBe('abc123');
    expect(session.repo).toBe('echoomegaprime/echo-cli');
  });

  it('brainstorm diverges before converging (no criticism in diverge phase)', async () => {
    const seen: string[] = [];
    const adapters = new Map<string, ParticipantAdapter>();
    for (const s of seats()) adapters.set(s.id, new FakeAdapter(s.cli, prompt => { seen.push(prompt); return 'an idea'; }));
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters, stateDir: dir });
    const result = await engine.run({ agenda: 'Name the product', mode: 'brainstorm', turnMode: 'open', seats: seats(), rounds: 1 });
    expect(result.status).toBe('completed');
    const divergePrompts = seen.filter(p => p.includes('DIVERGE'));
    const convergePrompts = seen.filter(p => p.includes('CONVERGE'));
    expect(divergePrompts).toHaveLength(3);
    expect(divergePrompts[0]).toContain('Do NOT criticize');
    expect(convergePrompts).toHaveLength(3);
    const phases = readTranscript(result.transcriptJsonl).map(r => r.phase);
    expect(phases.indexOf('diverge')).toBeLessThan(phases.indexOf('converge'));
  });

  it('degrades when a CLI is unavailable and fails cleanly when none are present', async () => {
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters: fakes({ 'qwen-1': { present: false } }), stateDir: dir });
    const result = await engine.run({ agenda: 'Partial room', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1 });
    expect(result.status).toBe('degraded');
    expect(result.present).toEqual(['claude-1', 'codex-1']);
    expect(result.unavailable.join(' ')).toContain('qwen');

    const empty = new RoomEngine({ chair: new ScriptedChair(), adapters: fakes({ 'claude-1': { present: false }, 'codex-1': { present: false }, 'qwen-1': { present: false } }), stateDir: dir });
    const failed = await empty.run({ agenda: 'Nobody home', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1 });
    expect(failed.status).toBe('failed');
  });

  it('records motions put by seats in board mode', async () => {
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters: fakes({ 'claude-1': { text: 'Proposal ready.\nMOTION: Adopt the proposal.' } }), stateDir: dir });
    const result = await engine.run({ agenda: 'Motions', mode: 'board', turnMode: 'chair-called', seats: seats(), rounds: 1 });
    const motions = readTranscript(result.transcriptJsonl).filter(r => r.kind === 'motion');
    expect(motions).toHaveLength(1);
    expect(motions[0].text).toContain('Adopt the proposal');
  });
});

/* ---- Fix round 2026-12-18: fixtures are the exact strings from the
 * first live proof (QUENCH, room-2026-12-18T08-34-12-443Z-4cb6bbd9). ---- */

const PROOF1_CLOSE = `**DECISION: Identify a specific, measurable goal for the first real task within a limited timeframe.**

**ACTION:** Muse-1 to propose a brainstorming session to come up with potential goals. (Muse-1)
**ACTION:** Claude-2 to refine the proposed goals to ensure they are measurable and actionable. (Claude-2)
**ACTION:** Gemini-3 to facilitate a discussion to combine creativity with practicality. (Gemini-3)
**ACTION:** Grok-4 to review and critique the proposals to ensure they align with the goal. (Grok-4)
**ACTION:** Qwen-5 to provide detailed information on a specific topic to support the task. (Qwen-5)`;

const PROOF1_FABRICATED_SUMMARY = `**Summary of Discussion:**

1. **Introduction and Self-Introduction:**
   - **Muse-1:** Introduces as Muse, running the Muse model, and highlights their strength in generating original and creative ideas.
   - **Gemini-3:** Introduces as Gemini, running the Gemini model, and notes their strength in versatility and topic adaptation.
   - **Qwen-5:** Introduces as Qwen, running the Qwen model, and emphasizes their proficiency in detailed and accurate information generation.

2. **Identifying the First Real Task:**
   - **Gemini-3:** Proposed a hybrid approach, combining brainstorming with a focused analysis of the proposed task to ensure both creativity and practicality.
   - **Qwen-5:** Suggested a task that involves generating detailed information on a specific topic, ensuring accuracy and completeness.`;

const PROOF1_FABRICATED_OPEN = `**Muse-1 (Muse, Proposer):** Hello, I am Muse-1. I run the Muse model and my greatest strength is my ability to generate original and creative ideas.

**Gemini-3 (Gemini, Proposer):** Hello, I am Gemini-3. I run the Gemini model and my greatest strength is my versatility and ability to understand and adapt to various topics.`;

const proof1Seats: SeatSpec[] = [
  { id: 'muse-1', cli: 'muse', role: 'proposer' },
  { id: 'claude-2', cli: 'claude', role: 'critic' },
  { id: 'gemini-3', cli: 'gemini', role: 'proposer' },
  { id: 'grok-4', cli: 'grok', role: 'critic' },
  { id: 'qwen-5', cli: 'qwen', role: 'builder' },
];

function turn(speaker: string, text: string, seq: number): TurnRecord {
  return { seq, ts: '2026-12-18T08:34:12.000Z', roomId: 'room-test', speaker, kind: 'turn', phase: 'discuss', text };
}

const proof1Transcript: TurnRecord[] = [
  turn('muse-1', 'Ready to open with concrete proposals.', 3),
  turn('claude-2', 'My prompt came through as just "You" — what should I do?', 4),
  turn('gemini-3', '(seat failed to speak: gemini returned no output (exit 1))', 5),
  turn('grok-4', 'I am now the critic seat for this session.', 6),
  turn('qwen-5', '(seat failed to speak: qwen returned no output (exit 1))', 7),
];

describe('extractor (fix round)', () => {
  it('extracts the proof-1 markdown forms: whole-line bold DECISION, label-only bold ACTION', () => {
    expect(extractLabeledLines(PROOF1_CLOSE, 'DECISION')).toEqual([
      'Identify a specific, measurable goal for the first real task within a limited timeframe.',
    ]);
    const actions = extractLabeledLines(PROOF1_CLOSE, 'ACTION');
    expect(actions).toHaveLength(5);
    expect(actions[0]).toBe('Muse-1 to propose a brainstorming session to come up with potential goals. (Muse-1)');
    expect(actions[4]).toBe('Qwen-5 to provide detailed information on a specific topic to support the task. (Qwen-5)');
  });
  it('still extracts the bare forms and bold MOTION lines', () => {
    expect(extractLabeledLines('DECISION: Bare decision.\nACTION: Bare action.', 'DECISION')).toEqual(['Bare decision.']);
    expect(extractLabeledLines('DECISION: Bare decision.\nACTION: Bare action.', 'ACTION')).toEqual(['Bare action.']);
    expect(extractLabeledLines('Some words.\n**MOTION:** Adopt the plan.', 'MOTION')).toEqual(['Adopt the plan.']);
    expect(extractLabeledLines('Nothing labeled here.', 'DECISION')).toEqual([]);
  });
});

describe('chair grounding validator (fix round)', () => {
  const config = { agenda: 'First live boardroom proof.', mode: 'board' as const, turnMode: 'round-robin' as const, seats: proof1Seats };
  it('flags the proof-1 fabricated summary: attributions to seats that never spoke', () => {
    const violations = validateChairText(PROOF1_FABRICATED_SUMMARY, 'item-summary', config, proof1Transcript);
    expect(violations.length).toBeGreaterThanOrEqual(4);
    expect(violations.join(' ')).toContain('gemini-3');
    expect(violations.join(' ')).toContain('qwen-5');
    expect(violations.join(' ')).not.toContain('muse-1');
    expect(violations.join(' ')).not.toContain('grok-4');
  });
  it('flags the proof-1 fabricated open: chair writing in a seat voice', () => {
    const violations = validateChairText(PROOF1_FABRICATED_OPEN, 'open', config, []);
    expect(violations.length).toBeGreaterThanOrEqual(2);
    expect(violations.join(' ')).toContain('muse-1');
    expect(violations.join(' ')).toContain('gemini-3');
  });
  it('passes a grounded summary: silent seats noted as silent, future assignments allowed', () => {
    const clean = [
      'Gemini-3 and Qwen-5 did not speak; their turns failed.',
      'Muse-1 proposed opening with a brainstorming session. Grok-4 argued for a defined goal first.',
      '**ACTION:** Gemini-3 to facilitate a discussion to combine creativity with practicality. (Gemini-3)',
      'Gemini-3 will prepare the background brief before the next session.',
    ].join('\n');
    expect(validateChairText(clean, 'item-summary', config, proof1Transcript)).toEqual([]);
    expect(validateChairText('Room open. Agenda: decide the first task. Rules: one speaker at a time. A good outcome is a single clear decision.', 'open', config, [])).toEqual([]);
  });
});

describe('chair grounding in the engine (fix round)', () => {
  const cleanClose = async () => 'Room closed.\nDECISION: Proceed with the consensus direction.\nACTION: Chair to circulate the transcript (owner: echo).';
  it('regenerates a fabricating open once and records pass-after-retry', async () => {
    const chair: Chair = {
      open: async (ctx: ChairContext) => ctx.correction
        ? `Room open. Agenda: ${ctx.config.agenda}. Rules stated. A good outcome is one clear decision.`
        : '**Claude-1 (Claude, Proposer):** Hello, I am Claude-1. I run the Claude model and my greatest strength is analysis.',
      summarize: async () => 'Summary: contributions on record.',
      close: cleanClose,
    };
    const engine = new RoomEngine({ chair, adapters: fakes({}), stateDir: dir });
    const result = await engine.run({ agenda: 'Grounding', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1 });
    const records = readTranscript(result.transcriptJsonl);
    const open = records.find(r => r.kind === 'chair' && r.phase === 'open');
    expect(open?.text).toContain('Room open.');
    expect(records.some(r => r.kind === 'system' && r.text.includes('chair-grounding') && r.text.includes('rejected'))).toBe(true);
    const session = JSON.parse(readFileSync(result.sessionRecord, 'utf8'));
    expect(session.chairGrounding.open).toBe('pass-after-retry');
  });
  it('flags a chair that keeps fabricating: FAILED in transcript and session record', async () => {
    const chair: Chair = {
      open: async () => '**Claude-1 (Claude, Proposer):** Hello, I am Claude-1. I run the Claude model and my greatest strength is analysis.',
      summarize: async () => 'Summary: contributions on record.',
      close: cleanClose,
    };
    const engine = new RoomEngine({ chair, adapters: fakes({}), stateDir: dir });
    const result = await engine.run({ agenda: 'Grounding', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1 });
    const records = readTranscript(result.transcriptJsonl);
    expect(records.some(r => r.kind === 'system' && r.text.includes('chair-grounding: FAILED phase=open'))).toBe(true);
    const session = JSON.parse(readFileSync(result.sessionRecord, 'utf8'));
    expect(session.chairGrounding.open).toBe('failed');
  });
  it('records per-seat latency in the session record', async () => {
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters: fakes({}), stateDir: dir });
    const result = await engine.run({ agenda: 'Latency', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1 });
    const session = JSON.parse(readFileSync(result.sessionRecord, 'utf8'));
    expect(session.latencyMs['claude-1']).toBeGreaterThanOrEqual(0);
    const turns = readTranscript(result.transcriptJsonl).filter(r => r.kind === 'turn');
    expect(turns.every(r => typeof r.durationMs === 'number')).toBe(true);
  });
});

describe('chair model selection (fix round)', () => {
  it('ranks the strongest local chat model first and excludes embedding models', () => {
    expect(rankChairModels(['nomic-embed-text:latest', 'echo-steward:latest', 'echo-steward:4b-gs343v8_r7_dpo', 'qwen2.5-coder:7b']))
      .toEqual(['qwen2.5-coder:7b', 'echo-steward:4b-gs343v8_r7_dpo', 'echo-steward:latest']);
    expect(rankChairModels(['qwen2.5-coder:7b', 'qwen2.5:32b', 'llama3.1:8b'])[0]).toBe('qwen2.5:32b');
    expect(rankChairModels(['nomic-embed-text:latest'])).toEqual([]);
  });
});

describe('adapter prompt delivery (fix round)', () => {
  const TRICKY = 'You are seat "test-1" (probe) in an Echo boardroom. Your role: critic.\nAgenda: Decide 100% of the plan & the "quoted" bits (carefully).\nReply with exactly this token and nothing else: PROMPT-OK "seven" (7) & done.';
  function fakeCli(): string {
    const script = join(dir, 'fake-cli.mjs');
    writeFileSync(script, `#!/usr/bin/env node
import { readFileSync } from 'node:fs';
let data = '';
process.stdin.on('data', d => { data += d; });
process.stdin.on('end', () => {
  const argv = process.argv.slice(2);
  if (argv.includes('--version')) { console.log('fake-cli 1.0'); return; }
  const pf = argv.indexOf('--prompt-file');
  if (pf >= 0) { console.log(JSON.stringify({ argv, stdin: data, file: readFileSync(argv[pf + 1], 'utf8') })); return; }
  console.log(JSON.stringify({ argv, stdin: data }));
});
`, { mode: 0o755 });
    chmodSync(script, 0o755);
    return script;
  }
  it('delivers the full prompt on stdin, never as an argv element (claude/gemini/qwen shape)', async () => {
    const spec: CliSpec = { family: 'claude', binaries: [fakeCli()], versionArgs: ['--version'], promptVia: 'stdin', stdinArgv: ['-p', 'DIRECTIVE'], argv: p => ['-p', p], verified: 'test fake' };
    const adapter = new CliAdapter('claude', spec);
    expect((await adapter.availability()).available).toBe(true);
    const parsed = JSON.parse(await adapter.speak(TRICKY));
    expect(parsed.stdin).toBe(TRICKY);
    expect(parsed.argv).toEqual(['-p', 'DIRECTIVE']);
  });
  it('delivers the prompt via --prompt-file and cleans the file up (muse shape)', async () => {
    const spec: CliSpec = { family: 'muse', binaries: [fakeCli()], versionArgs: ['--version'], promptVia: 'prompt-file', argv: p => ['exec', p], promptFileArgv: path => ['exec', '--prompt-file', path], verified: 'test fake' };
    const adapter = new CliAdapter('muse', spec, { promptDir: dir });
    const parsed = JSON.parse(await adapter.speak(TRICKY));
    expect(parsed.file).toBe(TRICKY);
    const usedPath = parsed.argv[parsed.argv.indexOf('--prompt-file') + 1] as string;
    expect(existsSync(usedPath)).toBe(false);
  });
  it('codex detector checks the Codex app launch paths, not just npm shims', () => {
    const candidates = codexBinaryCandidates();
    expect(candidates.length).toBeGreaterThan(1);
    expect(CLI_SPECS.codex.binaries).toEqual(candidates);
    if (process.platform === 'win32') {
      expect(candidates.some(c => c.includes('.sandbox-bin'))).toBe(true);
      expect(candidates.some(c => c.includes('Programs\\OpenAI\\Codex'))).toBe(true);
    }
  });
});

describe('capability + esh', () => {
  it('exposes the echo.boardroom SDK cap with three methods', () => {
    expect(Object.keys(BOARDROOM_CAPABILITY.methods)).toEqual(['echo.boardroom.create_room', 'echo.boardroom.run_turn', 'echo.boardroom.close_room']);
  });
  it('create/run/close lifecycle works through the capability handlers', async () => {
    const handle = await boardroomCreateRoom({ agenda: 'Cap test', seats: seats() }, dir);
    const result = await boardroomRunAndClose(handle, { adapters: fakes({}) });
    expect(result.status).toBe('completed');
  });
  it('smoke test passes on fakes', async () => {
    const result = await boardroomSmoke(dir);
    expect(result.status).toBe('completed');
    expect(result.turns).toBeGreaterThan(4);
  });
  it('esh discovery tolerates missing dirs', () => {
    expect(discoverEshSeats([join(dir, 'nope')])).toEqual({});
  });
});
