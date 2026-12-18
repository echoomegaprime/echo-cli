/**
 * Boardroom voice bridge: connects the shared voice module to the room
 * engine. The engine stays transport-free — it calls these interfaces and
 * records the returned audio references in the transcript.
 *
 * Bob's spoken turn: a HumanTurnSource yields at most one utterance per
 * poll. The file source transcribes an existing audio file through an STT
 * provider. Nothing here opens a microphone (HP Lyra node mics are muted
 * on Bob's standing order; live capture is a host integration point).
 */
import { join } from 'node:path';
import type { SttProvider, TtsProvider } from '../voice/types.js';
import type { VoiceAssignment } from '../voice/voices.js';

export interface RoomVoice {
  /** Seat (non-chair) turns are spoken aloud too, not just the chair. */
  readonly speakSeats: boolean;
  /** Synthesize one utterance into the room dir; returns the audio ref. */
  speakText(speaker: string, text: string, roomDir: string): Promise<string>;
}

export class TtsRoomVoice implements RoomVoice {
  readonly speakSeats: boolean;
  private seq = 0;
  constructor(
    private provider: TtsProvider,
    private assignment: VoiceAssignment,
    opts: { speakSeats?: boolean } = {},
  ) { this.speakSeats = opts.speakSeats === true; }

  async speakText(speaker: string, text: string, roomDir: string): Promise<string> {
    const voice = speaker === 'echo' || speaker === 'chair'
      ? this.assignment.chair
      : this.assignment.bySeat.get(speaker) || this.assignment.chair;
    const n = ++this.seq;
    const outPath = join(roomDir, 'audio', `${String(n).padStart(4, '0')}-${speaker}.wav`);
    const result = await this.provider.speak({ text: text.slice(0, 5000), voice, outPath, format: 'wav' });
    return result.audioRef;
  }
}

export interface HumanTurn { text: string; via: 'voice' | 'text' }

export interface HumanTurnSource {
  /** Return Bob's next utterance, or undefined when he has not spoken. */
  poll(): Promise<HumanTurn | undefined>;
}

/** Bob speaks into an audio file (recorded by the host); STT transcribes
 *  it once. Subsequent polls return undefined. */
export class FileSttHumanSource implements HumanTurnSource {
  private consumed = false;
  constructor(private stt: SttProvider, private audioPath: string) {}
  async poll(): Promise<HumanTurn | undefined> {
    if (this.consumed) return undefined;
    this.consumed = true;
    const res = await this.stt.transcribeFile(this.audioPath);
    const text = res.text.trim();
    return text ? { text, via: 'voice' } : undefined;
  }
}

/** Scripted human source for tests and offline smoke. */
export class ScriptedHumanSource implements HumanTurnSource {
  private queue: (HumanTurn | undefined)[];
  constructor(turns: (string | undefined)[]) {
    this.queue = turns.map(t => (t ? { text: t, via: 'voice' as const } : undefined));
  }
  async poll(): Promise<HumanTurn | undefined> { return this.queue.length ? this.queue.shift() : undefined; }
}
