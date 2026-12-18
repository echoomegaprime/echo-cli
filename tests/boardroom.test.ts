import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeAdapter, CLI_SPECS } from '../src/code/boardroom/adapters.js';
import { RoomEngine, ScriptedChair } from '../src/code/boardroom/engine.js';
import { boardroomCreateRoom, boardroomRunAndClose, boardroomSmoke, BOARDROOM_CAPABILITY } from '../src/code/boardroom/capability.js';
import { readTranscript } from '../src/code/boardroom/transcript.js';
import { discoverEshSeats } from '../src/code/boardroom/esh.js';
import type { ParticipantAdapter, SeatSpec } from '../src/code/boardroom/types.js';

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
