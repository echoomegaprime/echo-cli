/**
 * Boardroom room engine. Echo chairs: frames the agenda, calls turns,
 * enforces brainstorm rules (diverge first, criticism only at convergence),
 * runs board motions/decisions, and closes with a signed-off record.
 * Turn modes: round-robin · chair-called (chair names the next speaker in its
 * interjections) · open (everyone responds to the running transcript).
 *
 * Chair grounding (fix round 2026-12-18, from the first live proof): the
 * proof-1 chair invented introductions and positions for seats — including
 * seats that never spoke. The engine therefore validates every chair text
 * against the recorded transcript before it enters the record:
 *  - the opening may not write in any seat's voice (nobody has spoken yet);
 *  - summaries and the close may not attribute a statement or position to a
 *    seat with no recorded turn (failed/absent seats said nothing).
 * A violating text is rejected and regenerated once with the violations
 * named; if it still violates, the text is kept but the failure is flagged
 * in the transcript and in the session record (chairGrounding).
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

/* ------------------------------------------------------------------ */
/* Labeled-line extraction: DECISION: / ACTION: / MOTION:              */
/* Tolerates the markdown forms real chairs emit (proof 1):            */
/*   **DECISION: text**        (whole line bold, colon inside)         */
/*   **ACTION:** text          (label-only bold)                       */
/*   DECISION: text            (bare)                                  */
/* ------------------------------------------------------------------ */

function labelPatterns(label: string): RegExp[] {
  return [
    new RegExp(`^\\*\\*${label}:\\s*(.+?)\\*\\*$`, 'i'),
    new RegExp(`^\\*\\*${label}:\\*\\*\\s*(.+)$`, 'i'),
    new RegExp(`^${label}:\\s*(.+)$`, 'i'),
  ];
}

export function extractLabeledLines(text: string, label: 'DECISION' | 'ACTION' | 'MOTION'): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    for (const re of labelPatterns(label)) {
      const m = line.match(re);
      if (m) { out.push(m[1].trim()); break; }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Chair grounding validation                                          */
/* ------------------------------------------------------------------ */

const SPEECH_VERB = /\b(said|says|propos\w+|suggest\w+|agre\w+|argu\w+|noted|notes|stated|states|emphas\w+|highlight\w+|introduc\w+|critiqu\w+|recommend\w+|believ\w+|support\w+|oppos\w+|rais\w+|conclud\w+|observ\w+|respond\w+|answer\w+|claim\w+|describ\w+|present\w+|offer\w+|mention\w+|remark\w+|insist\w+|warn\w+|urg\w+|prefer\w+)\b/i;
const FIRST_PERSON_VOICE = /\b(I am|I run|I'm|Hello, I|my greatest)\b/;

function escapeRegExp(s: string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function mentionsSeat(text: string, seat: SeatSpec): boolean {
  if (new RegExp(`\\b${escapeRegExp(seat.id)}\\b`, 'i').test(text)) return true;
  return new RegExp(`\\b${escapeRegExp(seat.cli)}\\b`, 'i').test(text);
}

/** Seats with a real recorded turn (a failed-to-speak placeholder is not a turn). */
export function seatsThatSpoke(transcript: TurnRecord[]): Set<string> {
  const spoke = new Set<string>();
  for (const r of transcript) {
    if (r.kind === 'turn' && !r.text.startsWith('(seat failed to speak:')) spoke.add(r.speaker);
  }
  return spoke;
}

/**
 * Returns grounding violations in a chair text (empty = grounded).
 * phase 'open' is checked against the no-seat-has-spoken rule; every other
 * phase against the no-attribution-to-silent-seats rule. Forward-looking
 * assignments ("X will …") are the chair's prerogative, not fabrication.
 */
export function validateChairText(text: string, phase: string, config: RoomConfig, transcript: TurnRecord[]): string[] {
  const violations: string[] = [];
  if (phase === 'open') {
    for (const line of text.split('\n')) {
      if (!FIRST_PERSON_VOICE.test(line)) continue;
      for (const seat of config.seats) {
        if (mentionsSeat(line, seat)) {
          violations.push(`open: chair writes in the voice of ${seat.id} before it has spoken: "${line.trim().slice(0, 140)}"`);
        }
      }
    }
    return violations;
  }
  const spoke = seatsThatSpoke(transcript);
  const silent = config.seats.filter(s => !spoke.has(s.id));
  if (!silent.length) return violations;
  for (const fragment of text.split(/(?<=[.!?])\s+|\n+/)) {
    const s = fragment.trim().replace(/^\*\*/, '');
    if (!s || /\bwill\b/i.test(s)) continue;
    if (/^(DECISION|ACTION|MOTION):/i.test(s)) continue;
    for (const seat of silent) {
      if (mentionsSeat(s, seat) && SPEECH_VERB.test(s)) {
        violations.push(`${phase}: chair attributes a statement to ${seat.id}, which has no recorded turn: "${s.slice(0, 160)}"`);
      }
    }
  }
  return violations;
}

/* ------------------------------------------------------------------ */
/* Chair model selection (Ollama)                                      */
/* ------------------------------------------------------------------ */

/**
 * Rank local Ollama models as chair candidates, strongest first.
 * Embedding models are excluded (they cannot chair); size is parsed from
 * the tag (`:7b`, `:32b`, …) — bigger generally means a more reliable
 * summarizer, which is exactly what grounding needs.
 */
export function rankChairModels(names: string[]): string[] {
  const sizeOf = (n: string): number => {
    const m = n.match(/[:-](\d+(?:\.\d+)?)b\b/i);
    return m ? parseFloat(m[1]) : 0;
  };
  return names
    .filter(n => !/embed/i.test(n))
    .sort((a, b) => sizeOf(b) - sizeOf(a) || a.localeCompare(b));
}

/** Default chair: Echo's own local model path (Ollama /api/chat, loopback-only). */
export class OllamaChair implements Chair {
  private endpoint: URL;
  readonly model: string;
  readonly selectionNote: string;
  constructor(endpoint: string, model: string, selectionNote = 'explicit model') {
    this.endpoint = validateEndpoint(endpoint);
    this.model = model;
    this.selectionNote = selectionNote;
  }

  /**
   * Build a chair, preferring the strongest local chat model the endpoint
   * actually has over the 7B default. The choice (and what it was made
   * from) is recorded on the chair and lands in the session record.
   */
  static async create(endpoint: string, opts: { model?: string } = {}): Promise<OllamaChair> {
    if (opts.model) return new OllamaChair(endpoint, opts.model, 'explicit model requested');
    const url = validateEndpoint(endpoint);
    try {
      const res = await fetch(new URL('api/tags', url), { signal: AbortSignal.timeout(5_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as { models?: { name?: string }[] };
      const names = (data.models || []).map(m => m.name).filter((n): n is string => !!n);
      const ranked = rankChairModels(names);
      if (ranked.length) {
        return new OllamaChair(endpoint, ranked[0], `auto-selected strongest local chat model of [${names.join(', ')}]`);
      }
    } catch { /* endpoint unreachable or unusable — fall through to the default */ }
    return new OllamaChair(endpoint, 'qwen2.5-coder:7b', 'auto-selection unavailable (endpoint unreachable); fell back to default qwen2.5-coder:7b');
  }

  private async ask(ctx: ChairContext, instruction: string): Promise<string> {
    const system = 'You are Echo, chair of a boardroom of AI CLI agents. Be decisive and concise. Ground every statement in the recorded transcript: never invent a statement, introduction, or position for any seat.';
    const correction = ctx.correction ? `\n\nGROUNDING CORRECTION (your previous text was rejected): ${ctx.correction}` : '';
    const user = `${instruction}${correction}\n\nAgenda: ${ctx.config.agenda}\nMode: ${ctx.config.mode}\nSeats: ${ctx.config.seats.map(s => `${s.id} (${s.cli}, ${s.role})`).join('; ')}\n\nTranscript so far:\n${renderTranscriptText(ctx.transcript, 12_000) || '(empty)'}`;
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
  open(ctx: ChairContext): Promise<string> {
    return this.ask(ctx, 'Open the room: frame the agenda, state the rules for this mode, and say what a good outcome looks like. HARD RULE: no seat has spoken yet — do NOT introduce any seat, do NOT write in any seat\'s voice, and do NOT attribute any statement to any seat.');
  }
  summarize(ctx: ChairContext): Promise<string> {
    return this.ask(ctx, `Summarize the discussion for phase "${ctx.phase}": agreements, disagreements, open questions. HARD RULE: summarize ONLY the recorded turns in the transcript. A seat whose turn is missing or marked "(seat failed to speak: ...)" said NOTHING — do not attribute any statement, introduction, or position to it; you may only note that it did not speak.`);
  }
  close(ctx: ChairContext): Promise<string> {
    return this.ask(ctx, 'Close the room. Give a final summary grounded ONLY in the recorded turns (a seat with no recorded turn said nothing — never attribute a statement or position to it; you may still assign it a follow-up action). Then list every decision on its own line starting with "DECISION:" and every follow-up on its own line starting with "ACTION:" (include an owner in parentheses where known). Emit the DECISION:/ACTION: lines bare, without markdown bold.');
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

export type GroundingStatus = 'pass' | 'pass-after-retry' | 'failed';

export class RoomEngine {
  private grounding: Record<string, GroundingStatus> = {};
  private latencyMs: Record<string, number> = {};
  private chairLatencyMs = 0;
  constructor(private deps: EngineDeps) {}

  private noteGrounding(phase: string, status: GroundingStatus): void {
    const prev = this.grounding[phase];
    if (prev === 'failed' || status === 'failed') this.grounding[phase] = 'failed';
    else if (prev === 'pass-after-retry' || status === 'pass-after-retry') this.grounding[phase] = 'pass-after-retry';
    else this.grounding[phase] = 'pass';
  }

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

    // Chair calls run through the grounding validator: a text that writes in
    // a seat's voice (open) or attributes statements to silent seats is
    // rejected and regenerated once; a repeat failure is flagged on record.
    const chairCall = async (kind: 'open' | 'summarize' | 'close', phaseLabel: string, context: ChairContext): Promise<string> => {
      const invoke = (c: ChairContext) => kind === 'open' ? this.deps.chair.open(c) : kind === 'close' ? this.deps.chair.close(c) : this.deps.chair.summarize(c);
      const t0 = Date.now();
      let text = await invoke(context);
      this.chairLatencyMs += Date.now() - t0;
      const violations = validateChairText(text, phaseLabel, config, context.transcript);
      if (!violations.length) { this.noteGrounding(phaseLabel, 'pass'); return text; }
      record({ speaker: 'system', kind: 'system', phase: 'chair-grounding', text: `chair-grounding: ${phaseLabel} text rejected (${violations.length} violation(s)); regenerating once. ${violations.join(' ')}` });
      const correction = `Grounding violations in your previous ${phaseLabel} text: ${violations.join(' ')} Rewrite it citing ONLY the recorded turns; seats with no recorded turn said nothing.`;
      const t1 = Date.now();
      text = await invoke({ ...context, correction });
      this.chairLatencyMs += Date.now() - t1;
      const retryViolations = validateChairText(text, phaseLabel, config, context.transcript);
      if (!retryViolations.length) { this.noteGrounding(phaseLabel, 'pass-after-retry'); return text; }
      this.noteGrounding(phaseLabel, 'failed');
      record({ speaker: 'system', kind: 'system', phase: 'chair-grounding', text: `chair-grounding: FAILED phase=${phaseLabel} — regenerated text still violates grounding; kept on record flagged. ${retryViolations.join(' ')}` });
      return text;
    };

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

    record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'open', text: await chairCall('open', 'open', ctx()) });

    const speak = async (seat: SeatSpec, phase: string, item?: string) => {
      const adapter = this.deps.adapters.get(seat.id)!;
      let text: string;
      const t0 = Date.now();
      try { text = await adapter.speak(seatPrompt(config, seat, writer.all(), phase, item)); }
      catch (err) { text = `(seat failed to speak: ${err instanceof Error ? err.message : String(err)})`; }
      const durationMs = Date.now() - t0;
      this.latencyMs[seat.id] = (this.latencyMs[seat.id] || 0) + durationMs;
      record({ speaker: seat.id, cli: seat.cli, role: seat.role, eshSeat: seat.eshSeat, kind: 'turn', phase, text, durationMs });
      for (const motion of extractLabeledLines(text, 'MOTION')) {
        record({ speaker: seat.id, cli: seat.cli, role: seat.role, eshSeat: seat.eshSeat, kind: 'motion', phase, text: motion });
      }
    };

    const rounds = Math.max(1, Math.min(6, config.rounds ?? 2));
    if (config.mode === 'brainstorm') {
      for (let r = 1; r <= rounds; r++) for (const seat of present) await speak(seat, 'diverge');
      record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'converge', text: await chairCall('summarize', 'converge', { ...ctx(), phase: 'diverge' }) });
      for (const seat of present) await speak(seat, 'converge');
    } else {
      const items = config.items?.length ? config.items : [config.agenda];
      for (const item of items) {
        record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'item', text: `Agenda item: ${item}` });
        const speakers = config.turnMode === 'round-robin' || config.turnMode === 'open' ? present : [...present].sort((a, b) => (a.role === 'proposer' ? -1 : b.role === 'proposer' ? 1 : 0));
        for (let r = 1; r <= rounds; r++) for (const seat of speakers) await speak(seat, 'discuss', item);
        record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'item-summary', text: await chairCall('summarize', 'item-summary', { ...ctx(), phase: `item: ${item}` }) });
      }
    }

    const closeText = await chairCall('close', 'close', ctx());
    record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'chair', phase: 'close', text: closeText });
    for (const decision of extractLabeledLines(closeText, 'DECISION')) {
      record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'decision', phase: 'close', text: decision });
    }
    for (const action of extractLabeledLines(closeText, 'ACTION')) {
      record({ speaker: 'echo', cli: 'echo', role: 'chair', kind: 'action', phase: 'close', text: action });
    }
    return this.finish(writer, roomId, unavailable.length ? 'degraded' : 'completed', present, unavailable);
  }

  private finish(writer: TranscriptWriter, roomId: string, status: RoomResult['status'], present: SeatSpec[], unavailable: string[]): RoomResult {
    const records = writer.all();
    const chair = this.deps.chair as { model?: unknown; selectionNote?: unknown };
    const sessionRecord = {
      kind: 'echo.boardroom.session', roomId, status,
      repo: 'echoomegaprime/echo-cli', commit: this.deps.repoSha || 'unknown',
      seats: present.map(s => ({ id: s.id, cli: s.cli, role: s.role, eshSeat: s.eshSeat || null })),
      unavailable, turns: records.length,
      decisions: records.filter(r => r.kind === 'decision').map(r => r.text),
      actions: records.filter(r => r.kind === 'action').map(r => r.text),
      chair: typeof chair.model === 'string' ? { model: chair.model, selection: typeof chair.selectionNote === 'string' ? chair.selectionNote : 'n/a' } : null,
      chairGrounding: this.grounding,
      latencyMs: this.latencyMs,
      chairLatencyMs: this.chairLatencyMs,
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
