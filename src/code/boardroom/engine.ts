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
import { validateEndpoint } from '../model.js';

export interface EngineDeps {
  chair: Chair;
  adapters: Map<string, ParticipantAdapter>; // keyed by seat id
  stateDir: string;
  repoSha?: string;
  now?: () => Date;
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
      : 'BOARD MEETING: be concrete. You may put a motion on its own line starting with "MOTION:". Stay on the current agenda item.';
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
      return this.finish(writer, roomId, 'failed', present, unavailable);
    }

    record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'open', text: await this.deps.chair.open(ctx()) });

    const speak = async (seat: SeatSpec, phase: string, item?: string) => {
      const adapter = this.deps.adapters.get(seat.id)!;
      let text: string;
      try { text = await adapter.speak(seatPrompt(config, seat, writer.all(), phase, item)); }
      catch (err) { text = `(seat failed to speak: ${err instanceof Error ? err.message : String(err)})`; }
      record({ speaker: seat.id, cli: seat.cli, role: seat.role, eshSeat: seat.eshSeat, kind: 'turn', phase, text });
      for (const line of text.split('\n')) {
        const m = line.trim().match(/^MOTION:\s*(.+)/i);
        if (m) record({ speaker: seat.id, cli: seat.cli, role: seat.role, eshSeat: seat.eshSeat, kind: 'motion', phase, text: m[1] });
      }
    };

    const rounds = Math.max(1, Math.min(6, config.rounds ?? 2));
    if (config.mode === 'brainstorm') {
      for (let r = 1; r <= rounds; r++) for (const seat of present) await speak(seat, 'diverge');
      record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'converge', text: await this.deps.chair.summarize({ ...ctx(), phase: 'diverge' }) });
      for (const seat of present) await speak(seat, 'converge');
    } else {
      const items = config.items?.length ? config.items : [config.agenda];
      for (const item of items) {
        record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'item', text: `Agenda item: ${item}` });
        const speakers = config.turnMode === 'round-robin' || config.turnMode === 'open' ? present : [...present].sort((a, b) => (a.role === 'proposer' ? -1 : b.role === 'proposer' ? 1 : 0));
        for (let r = 1; r <= rounds; r++) for (const seat of speakers) await speak(seat, 'discuss', item);
        record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'item-summary', text: await this.deps.chair.summarize({ ...ctx(), phase: `item: ${item}` }) });
      }
    }

    const closeText = await this.deps.chair.close(ctx());
    record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'close', text: closeText });
    for (const line of closeText.split('\n')) {
      const d = line.trim().match(/^DECISION:\s*(.+)/i); const a = line.trim().match(/^ACTION:\s*(.+)/i);
      if (d) record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'decision', phase: 'close', text: d[1] });
      if (a) record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'action', phase: 'close', text: a[1] });
    }
    return this.finish(writer, roomId, unavailable.length ? 'degraded' : 'completed', present, unavailable);
  }

  private finish(writer: TranscriptWriter, roomId: string, status: RoomResult['status'], present: SeatSpec[], unavailable: string[]): RoomResult {
    const records = writer.all();
    const sessionRecord = {
      kind: 'echo.boardroom.session', roomId, status,
      repo: 'echoomegaprime/echo-cli', commit: this.deps.repoSha || 'unknown',
      seats: present.map(s => ({ id: s.id, cli: s.cli, role: s.role, eshSeat: s.eshSeat || null })),
      unavailable, turns: records.length,
      decisions: records.filter(r => r.kind === 'decision').map(r => r.text),
      actions: records.filter(r => r.kind === 'action').map(r => r.text),
      closedAt: new Date().toISOString(),
    };
    const sessionPath = join(writer.dir, 'session-record.json');
    writeFileSync(sessionPath, JSON.stringify(sessionRecord, null, 2), { mode: 0o600 });
    return {
      roomId, dir: writer.dir, status,
      present: present.map(s => s.id), unavailable,
      decisions: sessionRecord.decisions, actions: sessionRecord.actions,
      turns: records.length, transcriptJsonl: writer.jsonlPath, transcriptMd: writer.mdPath, sessionRecord: sessionPath,
    };
  }
}
