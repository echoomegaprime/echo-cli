/**
 * Formal meeting order for board-mode boardrooms (Robert's-Rules-lite,
 * enforced by the chair through the engine):
 *   - Recognition: a seat speaks only when the chair grants it the floor,
 *     in speaking-queue order. No seat speaks out of turn.
 *   - Time-box: each turn has a limit; the chair warns on overrun.
 *   - Motions: a motion needs a second from a different seat or it dies.
 *   - Votes: a seconded motion is voted by name; every vote is recorded.
 *   - Interrupts: only the chair interrupts (the engine is the chair's
 *     hand — a seat's turn is never cut by another seat).
 * Brainstorm mode uses the queue + time-box only; motions are not put to
 * a second or a vote there (diverge first, converge second — unchanged).
 * Pure logic with an injected clock: fully unit-testable.
 */
import type { TurnRecord } from './types.js';

export type VoteValue = 'yes' | 'no' | 'abstain';
export type MotionStatus = 'pending-second' | 'open' | 'carried' | 'failed' | 'died';

export interface MotionRecord {
  id: number;
  text: string;
  mover: string;
  secondedBy?: string;
  status: MotionStatus;
  votes: { seat: string; vote: VoteValue }[];
}

export interface TurnTiming { seat: string; durationMs: number; overTime: boolean }

export class MeetingOrder {
  private queue: string[] = [];
  private floorHolder?: string;
  private turnStartMs = 0;
  readonly motions: MotionRecord[] = [];
  private motionSeq = 0;
  private now: () => number;

  constructor(private timeBoxMs = 120_000, now?: () => number) {
    this.now = now || (() => Date.now());
  }

  setQueue(seatIds: string[]): void { this.queue = [...seatIds]; }
  queueOrder(): string[] { return [...this.queue]; }
  currentFloor(): string | undefined { return this.floorHolder; }

  /** Chair grants the floor. Without an argument, the head of the queue. */
  grantFloor(seatId?: string): string | undefined {
    if (this.floorHolder) throw new Error(`floor is held by ${this.floorHolder}; only the chair may interrupt`);
    const seat = seatId ?? this.queue.shift();
    if (!seat) return undefined;
    if (seatId) this.queue = this.queue.filter(s => s !== seatId);
    this.floorHolder = seat;
    this.turnStartMs = this.now();
    return seat;
  }

  /** The floor holder yields; returns the timing verdict for the chair. */
  endTurn(): TurnTiming | undefined {
    if (!this.floorHolder) return undefined;
    const durationMs = this.now() - this.turnStartMs;
    const timing: TurnTiming = { seat: this.floorHolder, durationMs, overTime: durationMs > this.timeBoxMs };
    this.floorHolder = undefined;
    return timing;
  }

  proposeMotion(mover: string, text: string): MotionRecord {
    const motion: MotionRecord = { id: ++this.motionSeq, text, mover, status: 'pending-second', votes: [] };
    this.motions.push(motion);
    return motion;
  }

  /** A motion needs a second from a seat other than the mover. */
  secondMotion(id: number, seat: string): boolean {
    const m = this.motions.find(x => x.id === id);
    if (!m || m.status !== 'pending-second' || seat === m.mover) return false;
    m.secondedBy = seat;
    m.status = 'open';
    return true;
  }

  /** Kill a motion that found no second. */
  dieMotion(id: number): void {
    const m = this.motions.find(x => x.id === id);
    if (m && m.status === 'pending-second') m.status = 'died';
  }

  castVote(id: number, seat: string, vote: VoteValue): boolean {
    const m = this.motions.find(x => x.id === id);
    if (!m || m.status !== 'open' || m.votes.some(v => v.seat === seat)) return false;
    m.votes.push({ seat, vote });
    return true;
  }

  /** Close the vote: carried iff yes strictly exceeds no among votes cast. */
  closeVote(id: number): MotionRecord | undefined {
    const m = this.motions.find(x => x.id === id);
    if (!m || m.status !== 'open') return undefined;
    const yes = m.votes.filter(v => v.vote === 'yes').length;
    const no = m.votes.filter(v => v.vote === 'no').length;
    m.status = yes > no ? 'carried' : 'failed';
    return m;
  }
}

/** Parse a seat's reply to a second/vote call. Deliberately strict: the
 *  whole reply must be "SECOND" (optional punctuation) or open with
 *  "I second" — "second thoughts" is not a second. */
export function parseSecond(text: string): boolean {
  const t = text.trim();
  return /^second[.!]?$/i.test(t) || /^i second\b/i.test(t);
}
export function parseVote(text: string): VoteValue | undefined {
  const m = text.match(/VOTE:\s*(YES|NO|ABSTAIN)/i) || text.match(/^\s*(YES|NO|ABSTAIN)\b/i);
  return m ? (m[1].toLowerCase() as VoteValue) : undefined;
}

/** Minutes of the meeting, generated at close from the transcript + order book. */
export function renderMinutes(input: {
  roomId: string; agenda: string; mode: string;
  present: string[]; unavailable: string[];
  records: TurnRecord[]; motions: MotionRecord[];
}): string {
  const decisions = input.records.filter(r => r.kind === 'decision');
  const actions = input.records.filter(r => r.kind === 'action');
  const lines: string[] = [
    `# Minutes — Boardroom ${input.roomId}`,
    '',
    `Agenda: ${input.agenda}`,
    `Mode: ${input.mode}`,
    `Present: ${input.present.join(', ') || '(none)'}`,
    ...(input.unavailable.length ? [`Unavailable: ${input.unavailable.join(' | ')}`] : []),
    '',
    '## Decisions',
    ...(decisions.length ? decisions.map(d => `- ${d.text}`) : ['- (none recorded)']),
    '',
    '## Action items',
    ...(actions.length ? actions.map(a => `- ${a.text}`) : ['- (none recorded)']),
    '',
    '## Motions and votes',
  ];
  if (!input.motions.length) lines.push('- (no motions)');
  for (const m of input.motions) {
    lines.push(`- Motion #${m.id} by ${m.mover}: "${m.text}" — **${m.status}**${m.secondedBy ? ` (seconded by ${m.secondedBy})` : ''}`);
    for (const v of m.votes) lines.push(`  - ${v.seat}: ${v.vote.toUpperCase()}`);
  }
  const human = input.records.filter(r => r.speaker === 'bob');
  if (human.length) {
    lines.push('', '## Principal (Bob) — spoken turns', ...human.map(h => `- [${h.phase}] ${h.text}`));
  }
  lines.push('', `Turns on record: ${input.records.length}`, '');
  return lines.join('\n');
}
