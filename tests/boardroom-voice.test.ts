import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeAdapter } from '../src/code/boardroom/adapters.js';
import { RoomEngine, ScriptedChair } from '../src/code/boardroom/engine.js';
import { MeetingOrder, parseSecond, parseVote } from '../src/code/boardroom/order.js';
import { TtsRoomVoice, ScriptedHumanSource, FileSttHumanSource } from '../src/code/boardroom/voice-bridge.js';
import { readTranscript } from '../src/code/boardroom/transcript.js';
import { FakeTtsProvider, FakeSttProvider } from '../src/code/voice/providers.js';
import { assignVoices } from '../src/code/voice/voices.js';
import type { ParticipantAdapter, SeatSpec } from '../src/code/boardroom/types.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'boardroom-voice-')); });

const seats = (): SeatSpec[] => [
  { id: 'claude-1', cli: 'claude', role: 'proposer' },
  { id: 'codex-1', cli: 'codex', role: 'critic' },
  { id: 'qwen-1', cli: 'qwen', role: 'builder' },
];

/** Fake seat that answers the chair's narrow calls by the book. */
function parliamentary(map: Record<string, { turn: string; second?: boolean; vote?: string }>): Map<string, ParticipantAdapter> {
  const m = new Map<string, ParticipantAdapter>();
  for (const s of seats()) {
    const spec = map[s.id] || { turn: `${s.id} contributes.` };
    m.set(s.id, new FakeAdapter(s.cli, prompt => {
      if (prompt.includes('one narrow purpose')) return spec.second ? 'SECOND' : 'PASS';
      if (prompt.includes('calls the vote')) return `VOTE: ${spec.vote || 'ABSTAIN'}`;
      return spec.turn;
    }));
  }
  return m;
}

describe('meeting order (unit)', () => {
  it('floor is granted in queue order and only the chair interrupts', () => {
    const order = new MeetingOrder(1000, () => 0);
    order.setQueue(['a', 'b', 'c']);
    expect(order.grantFloor()).toBe('a');
    expect(() => order.grantFloor()).toThrow(/only the chair may interrupt/);
    order.endTurn();
    expect(order.grantFloor()).toBe('b');
  });
  it('a motion needs a second from another seat, votes are by name, majority carries', () => {
    const order = new MeetingOrder();
    const motion = order.proposeMotion('a', 'Ship it');
    expect(order.secondMotion(motion.id, 'a')).toBe(false); // mover cannot second
    expect(order.secondMotion(motion.id, 'b')).toBe(true);
    expect(order.castVote(motion.id, 'a', 'yes')).toBe(true);
    expect(order.castVote(motion.id, 'a', 'no')).toBe(false); // one vote per seat
    order.castVote(motion.id, 'b', 'yes');
    order.castVote(motion.id, 'c', 'no');
    expect(order.closeVote(motion.id)?.status).toBe('carried');
    expect(motion.votes).toEqual([{ seat: 'a', vote: 'yes' }, { seat: 'b', vote: 'yes' }, { seat: 'c', vote: 'no' }]);
  });
  it('time-box flags an over-long turn', () => {
    let t = 0;
    const order = new MeetingOrder(1000, () => t);
    order.setQueue(['a']);
    order.grantFloor();
    t = 5000;
    expect(order.endTurn()?.overTime).toBe(true);
  });
  it('parses seconds and votes strictly', () => {
    expect(parseSecond('SECOND')).toBe(true);
    expect(parseSecond('I second the motion')).toBe(true);
    expect(parseSecond('second thoughts, no')).toBe(false);
    expect(parseVote('VOTE: YES')).toBe('yes');
    expect(parseVote('VOTE: NO')).toBe('no');
    expect(parseVote('maybe later')).toBeUndefined();
  });
});

describe('room engine — formal order', () => {
  it('a seconded motion is voted by name and carried; minutes record it', async () => {
    const adapters = parliamentary({
      'claude-1': { turn: 'Proposal ready.\nMOTION: Adopt the proposal.', vote: 'YES' },
      'codex-1': { turn: 'Noted.', second: true, vote: 'YES' },
      'qwen-1': { turn: 'Noted.', vote: 'NO' },
    });
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters, stateDir: dir });
    const result = await engine.run({ agenda: 'Order test', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1 });
    expect(result.status).toBe('completed');
    const records = readTranscript(result.transcriptJsonl);
    const votes = records.filter(r => r.kind === 'vote');
    expect(votes.map(v => v.speaker)).toEqual(['claude-1', 'codex-1', 'qwen-1']);
    expect(votes.map(v => v.text.split(' ')[0])).toEqual(['YES', 'YES', 'NO']);
    const session = JSON.parse(readFileSync(result.sessionRecord, 'utf8'));
    expect(session.motions).toHaveLength(1);
    expect(session.motions[0].status).toBe('carried');
    expect(session.motions[0].secondedBy).toBe('codex-1');
    const minutes = readFileSync(result.minutes!, 'utf8');
    expect(minutes).toContain('## Motions and votes');
    expect(minutes).toContain('**carried**');
    expect(minutes).toContain('qwen-1: NO');
  });

  it('a motion without a second dies and is never voted', async () => {
    const adapters = parliamentary({
      'claude-1': { turn: 'MOTION: Fund the moon base.' },
      'codex-1': { turn: 'Noted.' },
      'qwen-1': { turn: 'Noted.' },
    });
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters, stateDir: dir });
    const result = await engine.run({ agenda: 'No second', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1 });
    const records = readTranscript(result.transcriptJsonl);
    expect(records.filter(r => r.kind === 'vote')).toHaveLength(0);
    expect(records.some(r => r.text.includes('died for want of a second'))).toBe(true);
    const session = JSON.parse(readFileSync(result.sessionRecord, 'utf8'));
    expect(session.motions[0].status).toBe('died');
  });

  it('the chair warns when a turn overruns the time-box', async () => {
    let t = Date.parse('2026-12-18T00:00:00Z');
    const now = () => new Date((t += 10_000)); // every clock read jumps 10s
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters: parliamentary({}), stateDir: dir, now });
    const result = await engine.run({ agenda: 'Slow room', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1, turnTimeBoxSec: 5 });
    const records = readTranscript(result.transcriptJsonl);
    expect(records.some(r => r.kind === 'chair' && r.text.includes('time-box'))).toBe(true);
  });

  it('brainstorm keeps diverge-then-converge and does not put motions to a vote', async () => {
    const adapters = parliamentary({ 'claude-1': { turn: 'MOTION: not in brainstorm.' } });
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters, stateDir: dir });
    const result = await engine.run({ agenda: 'Storm', mode: 'brainstorm', turnMode: 'open', seats: seats(), rounds: 1 });
    const records = readTranscript(result.transcriptJsonl);
    expect(records.filter(r => r.kind === 'vote')).toHaveLength(0);
    const phases = records.map(r => r.phase);
    expect(phases.indexOf('diverge')).toBeLessThan(phases.indexOf('converge'));
  });
});

describe('room engine — voice mode and Bob\'s spoken turn', () => {
  it('chair turns are synthesized with per-seat voices; audio lands in the room dir', async () => {
    const tts = new FakeTtsProvider();
    const assignment = await assignVoices(tts, seats());
    const voice = new TtsRoomVoice(tts, assignment, { speakSeats: true });
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters: parliamentary({}), stateDir: dir, voice });
    const result = await engine.run({ agenda: 'Voiced room', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1 });
    const records = readTranscript(result.transcriptJsonl);
    const spoken = records.filter(r => r.audioRef);
    // chair: open + item + item-summary + close; seats: 3 turns (speakSeats on)
    expect(spoken.length).toBe(7);
    expect(spoken.every(r => existsSync(r.audioRef!))).toBe(true);
    const chairCalls = tts.calls.filter(c => c.voice.id === 'chair');
    const seatCalls = tts.calls.filter(c => c.voice.id !== 'chair');
    expect(chairCalls.length).toBe(4);
    expect(seatCalls.map(c => c.voice.id).sort()).toEqual(['claude-1', 'codex-1', 'qwen-1']);
  });

  it('voice failure degrades to text-only with one system record, room still completes', async () => {
    const tts = new FakeTtsProvider(false);
    const assignment = await assignVoices(tts, seats());
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters: parliamentary({}), stateDir: dir, voice: new TtsRoomVoice(tts, assignment) });
    const result = await engine.run({ agenda: 'Silent room', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1 });
    expect(result.status).toBe('completed');
    const records = readTranscript(result.transcriptJsonl);
    expect(records.filter(r => r.text.includes('Voice degraded'))).toHaveLength(1);
  });

  it('Bob\'s spoken turn lands in the transcript and the minutes', async () => {
    const human = new ScriptedHumanSource(['We ship on Friday. That is final.']);
    const engine = new RoomEngine({ chair: new ScriptedChair(), adapters: parliamentary({}), stateDir: dir, human });
    const result = await engine.run({ agenda: 'Principal present', mode: 'board', turnMode: 'round-robin', seats: seats(), rounds: 1, humanSeat: true });
    const records = readTranscript(result.transcriptJsonl);
    const bob = records.find(r => r.speaker === 'bob');
    expect(bob?.text).toContain('ship on Friday');
    expect(bob?.via).toBe('voice');
    expect(readFileSync(result.minutes!, 'utf8')).toContain('Principal (Bob)');
  });

  it('the file STT human source transcribes once and then stays silent', async () => {
    const stt = new FakeSttProvider(() => 'hey lyra, noted for the room');
    const source = new FileSttHumanSource(stt, '/bob.wav');
    expect((await source.poll())?.text).toContain('noted for the room');
    expect(await source.poll()).toBeUndefined();
    expect(stt.calls).toHaveLength(1);
  });
});
