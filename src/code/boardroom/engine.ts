/**
 * Boardroom room engine. Echo chairs: frames the agenda, calls turns,
 * enforces brainstorm rules (diverge first, criticism only at convergence),
 * runs board motions/decisions, and closes with a signed-off record.
 * Turn modes: round-robin · chair-called (chair names the next speaker in its
 * interjections) · open (everyone responds to the running transcript).
 */
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Chair, ChairContext, ParticipantAdapter, RoomConfig, RoomResult, SeatSpec, TurnRecord } from './types.js';
import { TranscriptWriter, renderTranscriptText } from './transcript.js';
import { MeetingOrder, parseSecond, parseVote, renderMinutes, type MotionRecord } from './order.js';
import type { HumanTurnSource, RoomVoice } from './voice-bridge.js';
import { validateEndpoint } from '../model.js';

export interface EngineDeps {
  chair: Chair;
  adapters: Map<string, ParticipantAdapter>; // keyed by seat id
  stateDir: string;
  repoSha?: string;
  now?: () => Date;
  /** Voice mode: chair turns (and seat turns when speakSeats) are synthesized. */
  voice?: RoomVoice;
  /** Bob's spoken-turn source, polled when config.humanSeat is set. */
  human?: HumanTurnSource;
}

/** Default chair: Echo's own local model path (Ollama /api/chat, loopback-only). */
export class OllamaChair implements Chair {
  private endpoint: URL;
  constructor(endpoint: string, private model: string) { this.endpoint = validateEndpoint(endpoint); }
  private async ask(ctx: ChairContext, instruction: string): Promise<string> {
    const system = 'You are Echo, chair of a boardroom of AI CLI agents. Be decisive and concise.';
    const user = `${instruction}\n\nAgenda: ${ctx.config.agenda}\nMode: ${ctx.config.mode}\nSeats: ${ctx.config.seats.map(s => `${s.id} (${s.cli}, ${s.role})`).join('; ')}\n\nTranscript so far:\n${renderTranscriptText(ctx.transcript, 12_000) || '(empty)'}`;
    const response = await fetch(new URL('api/chat', this.endpoint), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, stream: false, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) throw new Error(`Chair model HTTP ${response.status}`);
    const value = await response.json() as { message?: { content?: string } };
    const text = value.message?.content?.trim();
    if (!text) throw new Error('Chair model returned no content');
    return text;
  }
  open(ctx: ChairContext): Promise<string> { return this.ask(ctx, 'Open the room: frame the agenda, state the rules for this mode, and say what a good outcome looks like.'); }
  summarize(ctx: ChairContext): Promise<string> { return this.ask(ctx, `Summarize the discussion for phase "${ctx.phase}": agreements, disagreements, open questions.`); }
  close(ctx: ChairContext): Promise<string> {
    return this.ask(ctx, 'Close the room. Give a final summary, then list every decision on its own line starting with "DECISION:" and every follow-up on its own line starting with "ACTION:" (include an owner in parentheses where known).');
  }
}

/** Deterministic chair for tests and the SDK smoke test. */
export class ScriptedChair implements Chair {
  async open(ctx: ChairContext): Promise<string> { return `Room open. Agenda: ${ctx.config.agenda}. Mode: ${ctx.config.mode}. ${ctx.config.seats.length} seats called.`; }
  async summarize(ctx: ChairContext): Promise<string> { return `Chair summary after ${ctx.phase}: ${ctx.transcript.filter(t => t.kind === 'turn').length} contributions on record.`; }
  async close(ctx: ChairContext): Promise<string> {
    const topics = ctx.transcript.filter(t => t.kind === 'turn').length;
    return `Room closed. ${topics} contributions considered.\nDECISION: Proceed with the consensus direction from the transcript.\nACTION: Chair to circulate the transcript and decisions (owner: echo).`;
  }
}

function seatPrompt(config: RoomConfig, seat: SeatSpec, transcript: TurnRecord[], phase: string, item?: string): string {
  const rules = config.mode === 'brainstorm' && phase === 'diverge'
    ? 'BRAINSTORM — DIVERGE phase: offer ideas freely. Do NOT criticize or evaluate anyone\'s ideas in this phase.'
    : config.mode === 'brainstorm'
      ? 'BRAINSTORM — CONVERGE phase: evaluate, combine and stress-test the ideas on record; criticism is now in order.'
      : 'BOARD MEETING under formal order: speak only on your granted turn. Be concrete. You may put a motion on its own line starting with "MOTION:" — a motion needs a second from another seat and a recorded vote to carry. Stay on the current agenda item.';
  return [
    `You are seat "${seat.id}" (${seat.cli}) in an Echo boardroom. Your role: ${seat.role}.${seat.persona ? ` Persona: ${seat.persona}.` : ''}`,
    `Agenda: ${config.agenda}`,
    item ? `Current agenda item: ${item}` : '',
    `Phase: ${phase}. ${rules}`,
    '',
    'Discussion so far:',
    renderTranscriptText(transcript) || '(you speak first)',
    '',
    'Give your contribution now, in character for your role. Plain text only.',
  ].filter(Boolean).join('\n');
}

function secondPrompt(config: RoomConfig, motion: MotionRecord): string {
  return [
    `You are in an Echo boardroom (agenda: ${config.agenda}). The chair calls on you for one narrow purpose only.`,
    `Motion #${motion.id} by ${motion.mover}: "${motion.text}"`,
    'If you second this motion, reply with exactly one word: SECOND. Otherwise reply with exactly: PASS.',
  ].join('\n');
}

function votePrompt(config: RoomConfig, motion: MotionRecord): string {
  return [
    `You are in an Echo boardroom (agenda: ${config.agenda}). The chair calls the vote.`,
    `Motion #${motion.id} by ${motion.mover}: "${motion.text}" (seconded by ${motion.secondedBy || '?'})`,
    'Reply with exactly "VOTE: YES", "VOTE: NO", or "VOTE: ABSTAIN". Nothing else.',
  ].join('\n');
}

export class RoomEngine {
  constructor(private deps: EngineDeps) {}

  async run(config: RoomConfig): Promise<RoomResult> {
    const now = this.deps.now || (() => new Date());
    const roomId = `room-${now().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
    const writer = new TranscriptWriter(this.deps.stateDir, roomId, `Agenda: ${config.agenda} · mode=${config.mode} · turns=${config.turnMode}`);
    let seq = 0;
    const record = (partial: Omit<TurnRecord, 'seq' | 'ts' | 'roomId'>): TurnRecord => {
      const rec: TurnRecord = { ...partial, seq: ++seq, ts: now().toISOString(), roomId };
      writer.append(rec); return rec;
    };
    const ctx = (): ChairContext => ({ config, transcript: writer.all(), phase: 'discussion' });
    // Formal order: recognition queue, time-box, seconds, votes by name.
    const order = new MeetingOrder((config.turnTimeBoxSec ?? 120) * 1000, () => now().getTime());
    let voiceFailed = false;

    // Availability gate: the room runs with whoever is present.
    const present: SeatSpec[] = []; const unavailable: string[] = [];
    for (const seat of config.seats) {
      const adapter = this.deps.adapters.get(seat.id);
      if (!adapter) { unavailable.push(`${seat.id} (${seat.cli}): no adapter`); continue; }
      const avail = await adapter.availability();
      if (avail.available) present.push(seat);
      else unavailable.push(`${seat.id} (${seat.cli}): ${avail.detail || 'UNAVAILABLE'}`);
    }
    if (unavailable.length) record({ speaker: 'system', kind: 'system', phase: 'setup', text: `Unavailable seats degraded out: ${unavailable.join(' | ')}` });
    if (!present.length) {
      record({ speaker: 'system', kind: 'system', phase: 'setup', text: 'No participants available; room failed.' });
      return this.finish(writer, roomId, 'failed', present, unavailable, config, order);
    }

    /** Record, speaking the utterance aloud first when voice mode covers it. */
    const say = async (partial: Omit<TurnRecord, 'seq' | 'ts' | 'roomId'>): Promise<TurnRecord> => {
      let audioRef: string | undefined;
      const voice = this.deps.voice;
      if (voice && (partial.kind === 'chair' || (voice.speakSeats && partial.kind === 'turn'))) {
        try { audioRef = await voice.speakText(partial.speaker, partial.text, writer.dir); }
        catch (err) {
          if (!voiceFailed) {
            voiceFailed = true;
            record({ speaker: 'system', kind: 'system', phase: 'voice', text: `Voice degraded (continuing text-only): ${err instanceof Error ? err.message.slice(0, 200) : String(err)}` });
          }
        }
      }
      return record({ ...partial, audioRef });
    };

    /** One-purpose adapter call (second / vote) — not a transcript turn. */
    const adapterCall = async (seat: SeatSpec, prompt: string): Promise<string> => {
      const adapter = this.deps.adapters.get(seat.id)!;
      try { return await adapter.speak(prompt); } catch { return ''; }
    };

    const speak = async (seat: SeatSpec, phase: string, item?: string): Promise<string[]> => {
      const adapter = this.deps.adapters.get(seat.id)!;
      let text: string;
      try { text = await adapter.speak(seatPrompt(config, seat, writer.all(), phase, item)); }
      catch (err) { text = `(seat failed to speak: ${err instanceof Error ? err.message : String(err)})`; }
      await say({ speaker: seat.id, cli: seat.cli, role: seat.role, eshSeat: seat.eshSeat, kind: 'turn', phase, text });
      const motions: string[] = [];
      for (const line of text.split('\n')) {
        const m = line.trim().match(/^MOTION:\s*(.+)/i);
        if (m) { motions.push(m[1]); record({ speaker: seat.id, cli: seat.cli, role: seat.role, eshSeat: seat.eshSeat, kind: 'motion', phase, text: m[1] }); }
      }
      return motions;
    };

    /** Board mode: a motion needs a second, then a vote recorded by name. */
    const runMotions = async (mover: SeatSpec, motionTexts: string[], phase: string): Promise<void> => {
      for (const text of motionTexts) {
        const motion = order.proposeMotion(mover.id, text);
        let secondedBy: string | undefined;
        for (const other of present) {
          if (other.id === mover.id) continue;
          if (parseSecond(await adapterCall(other, secondPrompt(config, motion)))) { secondedBy = other.id; break; }
        }
        if (!secondedBy) {
          order.dieMotion(motion.id);
          record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'system', phase, text: `Motion #${motion.id} died for want of a second: "${text}"` });
          continue;
        }
        order.secondMotion(motion.id, secondedBy);
        record({ speaker: secondedBy, kind: 'system', phase, text: `Seconded motion #${motion.id}: "${text}"` });
        for (const seat of present) {
          const vote = parseVote(await adapterCall(seat, votePrompt(config, motion))) || 'abstain';
          order.castVote(motion.id, seat.id, vote);
          record({ speaker: seat.id, cli: seat.cli, role: seat.role, eshSeat: seat.eshSeat, kind: 'vote', phase, text: `${vote.toUpperCase()} on motion #${motion.id}: "${text}"` });
        }
        const closed = order.closeVote(motion.id);
        const yes = motion.votes.filter(v => v.vote === 'yes').length;
        const no = motion.votes.filter(v => v.vote === 'no').length;
        record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'system', phase, text: `Motion #${motion.id} ${closed?.status === 'carried' ? 'CARRIED' : 'FAILED'} ${yes}-${no}: "${text}"` });
      }
    };

    /** Bob's reserved seat: poll for a spoken turn and put it on record. */
    const humanTurn = async (phase: string): Promise<void> => {
      if (!config.humanSeat || !this.deps.human) return;
      try {
        const h = await this.deps.human.poll();
        if (h?.text.trim()) record({ speaker: 'bob', role: 'principal', kind: 'turn', phase, text: h.text.trim(), via: h.via });
      } catch (err) {
        record({ speaker: 'system', kind: 'system', phase: 'human', text: `Human turn source unavailable: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}` });
      }
    };

    /** Run one pass over the speaking queue: the chair grants the floor in
     *  order, the time-box is enforced, and (board mode) motions are put. */
    const speakInOrder = async (ordered: SeatSpec[], phase: string, item: string | undefined, processMotions: boolean): Promise<void> => {
      order.setQueue(ordered.map(s => s.id));
      let seatId: string | undefined;
      while ((seatId = order.grantFloor())) {
        const seat = ordered.find(s => s.id === seatId)!;
        const motions = await speak(seat, phase, item);
        const timing = order.endTurn();
        if (timing?.overTime) {
          await say({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase, text: `Chair warning: ${seat.id} exceeded the ${config.turnTimeBoxSec ?? 120}s time-box for this turn.` });
        }
        if (processMotions && motions.length) await runMotions(seat, motions, phase);
      }
    };

    await say({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'open', text: await this.deps.chair.open(ctx()) });

    const rounds = Math.max(1, Math.min(6, config.rounds ?? 2));
    if (config.mode === 'brainstorm') {
      // Diverge first (chair still enforces turn order), then converge.
      for (let r = 1; r <= rounds; r++) await speakInOrder(present, 'diverge', undefined, false);
      await say({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'converge', text: await this.deps.chair.summarize({ ...ctx(), phase: 'diverge' }) });
      await speakInOrder(present, 'converge', undefined, false);
      await humanTurn('human');
    } else {
      const items = config.items?.length ? config.items : [config.agenda];
      for (const item of items) {
        await say({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'item', text: `Agenda item: ${item}` });
        const speakers = config.turnMode === 'round-robin' || config.turnMode === 'open' ? present : [...present].sort((a, b) => (a.role === 'proposer' ? -1 : b.role === 'proposer' ? 1 : 0));
        for (let r = 1; r <= rounds; r++) await speakInOrder(speakers, 'discuss', item, true);
        await humanTurn('human');
        await say({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'item-summary', text: await this.deps.chair.summarize({ ...ctx(), phase: `item: ${item}` }) });
      }
    }

    const closeText = await this.deps.chair.close(ctx());
    await say({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'close', text: closeText });
    for (const line of closeText.split('\n')) {
      const d = line.trim().match(/^DECISION:\s*(.+)/i); const a = line.trim().match(/^ACTION:\s*(.+)/i);
      if (d) record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'decision', phase: 'close', text: d[1] });
      if (a) record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'action', phase: 'close', text: a[1] });
    }
    return this.finish(writer, roomId, unavailable.length ? 'degraded' : 'completed', present, unavailable, config, order);
  }

  private finish(writer: TranscriptWriter, roomId: string, status: RoomResult['status'], present: SeatSpec[], unavailable: string[], config: RoomConfig, order: MeetingOrder): RoomResult {
    const records = writer.all();
    const minutesPath = join(writer.dir, 'minutes.md');
    writeFileSync(minutesPath, renderMinutes({
      roomId, agenda: config.agenda, mode: config.mode,
      present: present.map(s => s.id), unavailable, records, motions: order.motions,
    }), { mode: 0o600 });
    const sessionRecord = {
      kind: 'echo.boardroom.session', roomId, status,
      repo: 'echoomegaprime/echo-cli', commit: this.deps.repoSha || 'unknown',
      seats: present.map(s => ({ id: s.id, cli: s.cli, role: s.role, eshSeat: s.eshSeat || null })),
      unavailable, turns: records.length,
      decisions: records.filter(r => r.kind === 'decision').map(r => r.text),
      actions: records.filter(r => r.kind === 'action').map(r => r.text),
      motions: order.motions.map(m => ({ id: m.id, text: m.text, mover: m.mover, secondedBy: m.secondedBy || null, status: m.status, votes: m.votes })),
      minutes: 'minutes.md',
      closedAt: new Date().toISOString(),
    };
    const sessionPath = join(writer.dir, 'session-record.json');
    writeFileSync(sessionPath, JSON.stringify(sessionRecord, null, 2), { mode: 0o600 });
    return {
      roomId, dir: writer.dir, status,
      present: present.map(s => s.id), unavailable,
      decisions: sessionRecord.decisions, actions: sessionRecord.actions,
      turns: records.length, transcriptJsonl: writer.jsonlPath, transcriptMd: writer.mdPath, sessionRecord: sessionPath,
      minutes: minutesPath,
    };
  }
}
