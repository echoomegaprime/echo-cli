/**
 * Shared voice module — provider-pluggable speech for the Echo CLI.
 *
 * TTS providers:
 *   echo-gateway  — Echo Voice Gateway via the Personality Forge MCP server
 *                   (local Chatterbox is the gateway default). THE default.
 *   elevenlabs    — ElevenLabs REST adapter. Configured only; never an
 *                   automatic fallback (repo rule: no automatic paid-provider
 *                   fallback). Key comes from the environment, never logged.
 *   piper         — local Piper binary (the hearing stack's local engine).
 *   fake          — tests only; writes a tiny silent WAV and records calls.
 *
 * STT providers:
 *   command       — pipes an audio file to a configured local command whose
 *                   stdout is the transcript (e.g. a whisper CLI).
 *   fake          — tests only; scripted transcripts.
 *
 * Nothing in this module captures a microphone. Live mic input is a host
 * integration point (the HP Lyra node's mics stay muted on Bob's standing
 * order, 2026-12-17 — this module wires code only).
 */

export type TtsProviderId = 'echo-gateway' | 'elevenlabs' | 'piper' | 'fake';
export type SttProviderId = 'command' | 'fake';

export interface ProviderStatus {
  provider: string;
  available: boolean;
  detail?: string;
}

/** A voice a seat (or the chair) speaks with. */
export interface VoiceProfile {
  /** Stable local id, e.g. "chair" or "claude-1". */
  id: string;
  provider: TtsProviderId;
  /** Gateway persona id (echo-gateway) — synthesis resolves it server-side. */
  personaId?: string;
  /** Provider-native voice id (elevenlabs). Never a secret. */
  providerVoiceId?: string;
  label: string;
}

export interface SpeakRequest {
  text: string;
  voice: VoiceProfile;
  /** When set, providers that produce files write the audio here. */
  outPath?: string;
  format?: 'wav' | 'mp3';
}

export interface SpeakResult {
  provider: TtsProviderId;
  voiceId: string;
  /** File path or URL/object reference to the audio. Never an audio blob. */
  audioRef: string;
  bytes?: number;
  /** True when the provider returned a reference without local bytes. */
  remote?: boolean;
}

export interface TtsProvider {
  readonly id: TtsProviderId;
  availability(): Promise<ProviderStatus>;
  listVoices(): Promise<VoiceProfile[]>;
  speak(req: SpeakRequest): Promise<SpeakResult>;
}

export interface TranscribeResult {
  text: string;
  /** Engine-reported confidence 0..1 when the engine provides one. */
  confidence?: number;
  provider: SttProviderId;
}

export interface SttProvider {
  readonly id: SttProviderId;
  availability(): Promise<ProviderStatus>;
  /** Transcribe an existing audio file. Never opens a microphone. */
  transcribeFile(path: string): Promise<TranscribeResult>;
}

/** Where synthesized speech goes. The default sink writes files; a host may
 *  substitute a playback sink. This module never auto-plays audio. */
export interface AudioSink {
  /** Persist/route one utterance; returns the reference to record. */
  put(roomDir: string, seq: number, speaker: string, result: SpeakResult): Promise<string>;
}
