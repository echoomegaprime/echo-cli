/**
 * Boardroom — multi-CLI discussion rooms chaired by Echo.
 * Types shared by adapters, the room engine, transcripts and the SDK cap.
 */
export type CliFamily = 'muse' | 'claude' | 'codex' | 'gemini' | 'grok' | 'qwen' | 'opencode' | 'copilot';
export const CLI_FAMILIES: CliFamily[] = ['muse', 'claude', 'codex', 'gemini', 'grok', 'qwen', 'opencode', 'copilot'];

export type RoomMode = 'brainstorm' | 'board';
export type TurnMode = 'round-robin' | 'chair-called' | 'open';

export interface SeatSpec {
  /** Seat id inside the room, e.g. "claude-1". */
  id: string;
  cli: CliFamily;
  /** Free-form role: chair-appointed roles like proposer, critic, builder. */
  role: string;
  persona?: string;
  /** ESH seat identity used for attribution when one exists (read-only). */
  eshSeat?: string;
}

export interface RoomConfig {
  agenda: string;
  mode: RoomMode;
  turnMode: TurnMode;
  seats: SeatSpec[];
  /** Discussion rounds after the chair opens (default 2). */
  rounds?: number;
  /** Agenda items for board mode; defaults to [agenda]. */
  items?: string[];
  /** Per-turn time-box in seconds for formal order (default 120). */
  turnTimeBoxSec?: number;
  /** Reserve a seat for Bob: the engine polls the human turn source at
   *  defined points and records his (spoken) turns as the principal. */
  humanSeat?: boolean;
}

export type TurnKind = 'chair' | 'turn' | 'motion' | 'decision' | 'action' | 'system' | 'vote';
export interface TurnRecord {
  seq: number;
  ts: string;
  roomId: string;
  speaker: string;
  cli?: CliFamily | 'echo';
  role?: string;
  eshSeat?: string;
  kind: TurnKind;
  phase: string;
  text: string;
  /** How the turn arrived when it matters: a spoken (STT) turn vs text. */
  via?: 'voice' | 'text';
  /** Audio reference when the turn was synthesized in voice mode. */
  audioRef?: string;
}

export interface RoomResult {
  roomId: string;
  dir: string;
  status: 'completed' | 'degraded' | 'failed';
  present: string[];
  unavailable: string[];
  decisions: string[];
  actions: string[];
  turns: number;
  transcriptJsonl: string;
  transcriptMd: string;
  sessionRecord: string;
  /** Minutes of the meeting (decisions, actions, motions, votes by name). */
  minutes?: string;
}

export interface Availability {
  cli: CliFamily;
  available: boolean;
  version?: string;
  detail?: string;
}

/** A participant that can take a turn. Implemented by CLI adapters and test fakes. */
export interface ParticipantAdapter {
  readonly cli: CliFamily;
  availability(): Promise<Availability>;
  /** Run one headless turn; prompt carries agenda, role and transcript context. */
  speak(prompt: string, opts?: { timeoutMs?: number; signal?: AbortSignal }): Promise<string>;
}

/** The chair: Echo itself, over the CLI's own model path. */
export interface Chair {
  open(ctx: ChairContext): Promise<string>;
  summarize(ctx: ChairContext): Promise<string>;
  /** Close must return text containing DECISION: / ACTION: lines for the record. */
  close(ctx: ChairContext): Promise<string>;
}
export interface ChairContext {
  config: RoomConfig;
  transcript: TurnRecord[];
  phase: string;
}
