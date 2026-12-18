/** `echo-code boardroom …` CLI surface. */
import { Command, Option } from 'commander';
import { execFileSync } from 'node:child_process';
import type { CliFamily, RoomConfig, SeatSpec } from './types.js';
import { CLI_FAMILIES } from './types.js';
import { detectAll } from './adapters.js';
import { OllamaChair } from './engine.js';
import { boardroomCreateRoom, boardroomRunAndClose, BOARDROOM_CAPABILITY } from './capability.js';
import { FileSttHumanSource, ScriptedHumanSource, TtsRoomVoice, type HumanTurnSource, type RoomVoice } from './voice-bridge.js';
import { createSttProvider, createTtsProvider, ElevenLabsTtsProvider } from '../voice/providers.js';
import { assignVoices } from '../voice/voices.js';

const output = (v: unknown) => console.log(JSON.stringify(v, null, 2));

function parseSeats(raw: string[]): SeatSpec[] {
  return raw.map((entry, i) => {
    const [cli, role, persona] = entry.split(':');
    if (!CLI_FAMILIES.includes(cli as CliFamily)) throw new Error(`seat "${entry}": cli must be one of ${CLI_FAMILIES.join(', ')}`);
    return { id: `${cli}-${i + 1}`, cli: cli as CliFamily, role: role || 'participant', persona };
  });
}

function repoSha(cwd: string): string {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

export function registerBoardroomCommands(code: Command, stateDirDefault: string): void {
  const room = code.command('boardroom').description('Boardroom — multi-CLI brainstorms and board meetings chaired by Echo');

  room.command('participants').description('Detect which AI CLIs are available to sit in a boardroom')
    .action(async () => output(await detectAll()));

  room.command('capability').description('Show the echo.boardroom SDK capability definition')
    .action(() => output(BOARDROOM_CAPABILITY));

  room.command('discuss').description('Open a room, run the discussion, close with decisions and action items')
    .requiredOption('--agenda <text>', 'Agenda / question for the room')
    .option('--seat <cli:role[:persona]>', 'Seat (repeatable)', (v: string, acc: string[]) => [...acc, v], [] as string[])
    .addOption(new Option('--mode <mode>', 'brainstorm or board').choices(['brainstorm', 'board']).default('board'))
    .addOption(new Option('--turns <mode>', 'Turn order').choices(['round-robin', 'chair-called', 'open']).default('round-robin'))
    .option('--rounds <n>', 'Rounds per phase/item', '2')
    .option('--item <text>', 'Board agenda item (repeatable)', (v: string, acc: string[]) => [...acc, v], [] as string[])
    .option('--state-dir <path>', 'Room data directory', stateDirDefault)
    .option('--model <name>', 'Chair (Echo) local model', process.env.ECHO_CODE_MODEL || 'qwen2.5-coder:7b')
    .option('--endpoint <origin>', 'Loopback Ollama origin for the chair', 'http://127.0.0.1:11434')
    .option('--voice', 'Voice mode: the chair speaks agenda, motions and decisions aloud (audio files land in the room dir)')
    .addOption(new Option('--voice-provider <id>', 'TTS provider for voice mode').choices(['echo-gateway', 'elevenlabs', 'piper', 'fake']).default('echo-gateway'))
    .option('--voice-seats', 'Also synthesize seat turns, not just the chair')
    .option('--turn-timebox <sec>', 'Per-turn time-box in seconds (formal order)', '120')
    .option('--human-seat', 'Reserve a seat for Bob: poll for his spoken turn at each agenda item')
    .option('--human-audio <path>', 'Audio file holding Bob\'s spoken turn (transcribed via ECHO_STT_CMD); without it the human seat stays silent — no mic is ever opened')
    .action(async (opts: { agenda: string; seat: string[]; mode: RoomConfig['mode']; turns: RoomConfig['turnMode']; rounds: string; item: string[]; stateDir: string; model: string; endpoint: string; voice?: boolean; voiceProvider: string; voiceSeats?: boolean; turnTimebox: string; humanSeat?: boolean; humanAudio?: string }) => {
      const seats = opts.seat.length ? parseSeats(opts.seat) : parseSeats(['claude:proposer', 'codex:critic', 'qwen:builder']);
      const handle = await boardroomCreateRoom({ agenda: opts.agenda, mode: opts.mode, turnMode: opts.turns, seats, rounds: Number(opts.rounds), items: opts.item, turnTimeBoxSec: Number(opts.turnTimebox), humanSeat: opts.humanSeat === true }, opts.stateDir);

      let voice: RoomVoice | undefined;
      if (opts.voice) {
        // ElevenLabs guard: voice mode synthesizes many utterances, so the
        // provider must prove a key AND remaining credits before the room
        // opens. Zero credits until the 2027-01-09 reset — refuse cleanly
        // rather than fail mid-meeting or burn the pool.
        if (opts.voiceProvider === 'elevenlabs') {
          const status = await new ElevenLabsTtsProvider().availability();
          if (!status.available) { output({ status: 'refused', reason: `elevenlabs voice mode unavailable: ${status.detail}` }); process.exitCode = 2; return; }
        }
        const provider = createTtsProvider(opts.voiceProvider);
        const assignment = await assignVoices(provider, seats);
        voice = new TtsRoomVoice(provider, assignment, { speakSeats: opts.voiceSeats === true });
      }

      let human: HumanTurnSource | undefined;
      if (opts.humanSeat) {
        human = opts.humanAudio
          ? new FileSttHumanSource(createSttProvider('command'), opts.humanAudio)
          : new ScriptedHumanSource([]);
      }

      const result = await boardroomRunAndClose(handle, { chair: new OllamaChair(opts.endpoint, opts.model), repoSha: repoSha(process.cwd()), voice, human });
      output(result);
      if (result.status === 'failed') process.exitCode = 2;
    });
}
