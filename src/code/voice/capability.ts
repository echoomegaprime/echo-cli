/**
 * Echo SDK capability for Voice (Plugin & Artifact Law: every capability
 * ships its SDK cap in the same build).
 *   echo.voice.providers     — TTS/STT provider status (default: gateway)
 *   echo.voice.speak         — synthesize one utterance via the configured
 *                              provider (default echo-gateway; ElevenLabs
 *                              only when explicitly selected)
 *   echo.voice.assign_voices — per-seat voice assignment for a boardroom
 *   echo.voice.wake_check    — fuzzy wake-phrase match over STT text
 * Handlers are transport-agnostic: any Echo SDK host can bind them.
 */
import type { SeatSpec } from '../boardroom/types.js';
import type { ProviderStatus, SpeakResult, TtsProvider } from './types.js';
import { createSttProvider, createTtsProvider, FakeTtsProvider } from './providers.js';
import { assignVoices, type VoiceAssignment } from './voices.js';
import { matchWakePhrase, type WakeMatch, type WakeMatchOptions } from './wakeword.js';

export const VOICE_CAPABILITY = {
  name: 'echo.voice',
  version: '1.0.0',
  methods: {
    'echo.voice.providers': { description: 'Status of the TTS providers (echo-gateway default, elevenlabs, piper, fake) and the configured STT provider.', input: ['provider?'] },
    'echo.voice.speak': { description: 'Synthesize text with the configured provider and a voice profile; returns an audio reference (file path or gateway ref), never audio bytes.', input: ['text', 'provider?', 'voice?', 'outPath?'] },
    'echo.voice.assign_voices': { description: 'Assign a distinct voice per boardroom seat; the chair voice is always distinct.', input: ['provider?', 'seats', 'overrides?'] },
    'echo.voice.wake_check': { description: 'Fuzzy wake-phrase match over an STT transcript or n-best hypotheses; returns accept / confirm / reject with the score.', input: ['text|hypotheses', 'phrases?', 'threshold?'] },
  },
} as const;

export async function voiceProviders(): Promise<ProviderStatus[]> {
  const out: ProviderStatus[] = [];
  for (const id of ['echo-gateway', 'elevenlabs', 'piper'] as const) {
    const p = createTtsProvider(id);
    out.push(await p.availability());
  }
  out.push(await createSttProvider('command').availability());
  return out;
}

export async function voiceSpeak(input: { text: string; provider?: string; voiceId?: string; personaId?: string; outPath?: string }, deps?: { provider?: TtsProvider }): Promise<SpeakResult> {
  if (!input.text?.trim()) throw new Error('text is required');
  const provider = deps?.provider || createTtsProvider(input.provider || 'echo-gateway');
  const voice = {
    id: input.voiceId || 'chair',
    provider: provider.id,
    personaId: input.personaId || (provider.id === 'echo-gateway' ? 'echo' : undefined),
    providerVoiceId: input.voiceId,
    label: input.voiceId || 'chair',
  };
  return provider.speak({ text: input.text, voice, outPath: input.outPath });
}

export async function voiceAssignVoices(input: { provider?: string; seats: SeatSpec[]; overrides?: Record<string, string> }, deps?: { provider?: TtsProvider }): Promise<VoiceAssignment> {
  const provider = deps?.provider || createTtsProvider(input.provider || 'echo-gateway');
  return assignVoices(provider, input.seats, input.overrides || {});
}

export function voiceWakeCheck(input: { text?: string; hypotheses?: string[] } & WakeMatchOptions): WakeMatch {
  const inputList = input.hypotheses?.length ? input.hypotheses : input.text ? [input.text] : [];
  if (!inputList.length) throw new Error('text or hypotheses is required');
  return matchWakePhrase(inputList, input);
}

/** Smoke test: fake provider + wake matcher — no real provider is touched. */
export async function voiceSmoke(): Promise<{ speak: SpeakResult; wake: WakeMatch; seats: number }> {
  const fake = new FakeTtsProvider();
  const assignment = await assignVoices(fake, [
    { id: 'claude-1', cli: 'claude', role: 'proposer' },
    { id: 'codex-1', cli: 'codex', role: 'critic' },
  ]);
  const speak = await fake.speak({ text: 'Voice smoke test.', voice: assignment.chair });
  const wake = matchWakePhrase('hey lyra, open the boardroom', {});
  return { speak, wake, seats: assignment.bySeat.size };
}
