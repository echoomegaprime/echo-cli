/** `echo-code voice …` CLI surface. */
import { Command, Option } from 'commander';
import { createTtsProvider, ElevenLabsTtsProvider } from './providers.js';
import { VOICE_CAPABILITY, voiceProviders, voiceSpeak, voiceWakeCheck } from './capability.js';

const output = (v: unknown) => console.log(JSON.stringify(v, null, 2));

export function registerVoiceCommands(code: Command): void {
  const voice = code.command('voice').description('Voice — Echo Voice Gateway / ElevenLabs / Piper speech, per-seat voices, fuzzy wake word');

  voice.command('providers').description('Show TTS/STT provider status (no synthesis is performed)')
    .action(async () => output(await voiceProviders()));

  voice.command('capability').description('Show the echo.voice SDK capability definition')
    .action(() => output(VOICE_CAPABILITY));

  voice.command('speak').description('Synthesize one utterance to a file (or a gateway audio reference). Never auto-plays.')
    .requiredOption('--text <text>', 'Text to synthesize')
    .addOption(new Option('--provider <id>', 'TTS provider (default: the Echo Voice Gateway)').choices(['echo-gateway', 'elevenlabs', 'piper', 'fake']).default('echo-gateway'))
    .option('--voice-id <id>', 'Provider voice id (elevenlabs) or voice profile id')
    .option('--persona <id>', 'Gateway persona id', 'echo')
    .option('--out <path>', 'Write audio to this file (required for elevenlabs/piper)')
    .action(async (opts: { text: string; provider: string; voiceId?: string; persona: string; out?: string }) => {
      // Zero-credit guard: a live ElevenLabs call first proves credits exist.
      // ElevenLabs has ZERO credits until the 2027-01-09 reset (2026-12-15
      // incident); test synthesis must never burn the pool.
      if (opts.provider === 'elevenlabs') {
        const probe = new ElevenLabsTtsProvider();
        const status = await probe.availability();
        if (!status.available) { output({ status: 'skipped', reason: status.detail }); process.exitCode = 2; return; }
        if (opts.text.length > 300) { output({ status: 'refused', reason: 'live ElevenLabs smoke is limited to one short sentence (<= 300 chars)' }); process.exitCode = 2; return; }
      }
      output(await voiceSpeak({ text: opts.text, provider: opts.provider, voiceId: opts.voiceId, personaId: opts.persona, outPath: opts.out }, { provider: createTtsProvider(opts.provider) }));
    });

  voice.command('wake-check').description('Fuzzy wake-phrase check over STT text (pure function; no audio, no mic)')
    .requiredOption('--text <text>', 'Transcript or hypothesis to test')
    .option('--phrase <phrase>', 'Wake phrase (repeatable; default: Lyra + Forge defaults)', (v: string, acc: string[]) => [...acc, v], [] as string[])
    .option('--threshold <n>', 'Match threshold (default 0.78)')
    .action((opts: { text: string; phrase: string[]; threshold?: string }) => {
      output(voiceWakeCheck({ text: opts.text, phrases: opts.phrase.length ? opts.phrase : undefined, threshold: opts.threshold ? Number(opts.threshold) : undefined }));
    });
}
