/**
 * Per-seat voice assignment for boardroom voice mode.
 * The chair's voice is always distinct from every seat voice. Assignment is
 * deterministic: the same room setup always gets the same voices.
 * Overrides map a seat id (or "chair") to a provider voice id / persona id.
 */
import type { SeatSpec } from '../boardroom/types.js';
import type { TtsProvider, VoiceProfile } from './types.js';

export interface VoiceAssignment {
  chair: VoiceProfile;
  bySeat: Map<string, VoiceProfile>;
}

export async function assignVoices(
  provider: TtsProvider,
  seats: SeatSpec[],
  overrides: Record<string, string> = {},
): Promise<VoiceAssignment> {
  const listed = await provider.listVoices().catch(() => [] as VoiceProfile[]);

  const fromListed = (voice: VoiceProfile, id: string): VoiceProfile => ({ ...voice, id });
  const synthetic = (id: string, personaOrVoice: string): VoiceProfile =>
    provider.id === 'echo-gateway'
      ? { id, provider: provider.id, personaId: personaOrVoice, label: personaOrVoice }
      : { id, provider: provider.id, providerVoiceId: personaOrVoice, label: personaOrVoice };

  let chair: VoiceProfile;
  if (overrides.chair) chair = synthetic('chair', overrides.chair);
  else if (provider.id === 'echo-gateway') chair = { id: 'chair', provider: provider.id, personaId: 'echo', label: 'Echo (chair)' };
  else if (listed.length) chair = fromListed(listed[0], 'chair');
  else chair = { id: 'chair', provider: provider.id, label: 'Chair (unassigned)' };

  const bySeat = new Map<string, VoiceProfile>();
  seats.forEach((seat, i) => {
    if (overrides[seat.id]) { bySeat.set(seat.id, synthetic(seat.id, overrides[seat.id])); return; }
    if (provider.id === 'echo-gateway') {
      bySeat.set(seat.id, { id: seat.id, provider: provider.id, personaId: seat.persona || `echo-${seat.cli}`, label: `${seat.id} (${seat.persona || `echo-${seat.cli}`})` });
      return;
    }
    if (listed.length) {
      // Seats start after the chair's voice so the chair stays distinct
      // whenever the provider has more than one voice.
      const voice = listed[(i + 1) % listed.length];
      bySeat.set(seat.id, fromListed(voice, seat.id));
      return;
    }
    bySeat.set(seat.id, { id: seat.id, provider: provider.id, label: `${seat.id} (unassigned)` });
  });
  return { chair, bySeat };
}
