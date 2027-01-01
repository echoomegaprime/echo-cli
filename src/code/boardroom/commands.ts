/** `echo-code boardroom …` CLI surface. */
import { Command, Option } from 'commander';
import { execFileSync } from 'node:child_process';
import type { CliFamily, RoomConfig, SeatSpec } from './types.js';
import { CLI_FAMILIES } from './types.js';
import { detectAll } from './adapters.js';
import { OllamaChair } from './engine.js';
import { boardroomCreateRoom, boardroomRunAndClose, BOARDROOM_CAPABILITY } from './capability.js';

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
    .option('--model <name>', 'Chair (Echo) local model (default: strongest local chat model on the endpoint; ECHO_CODE_MODEL also honored)', process.env.ECHO_CODE_MODEL)
    .option('--endpoint <origin>', 'Loopback Ollama origin for the chair', 'http://127.0.0.1:11434')
    .action(async (opts: { agenda: string; seat: string[]; mode: RoomConfig['mode']; turns: RoomConfig['turnMode']; rounds: string; item: string[]; stateDir: string; model?: string; endpoint: string }) => {
      const seats = opts.seat.length ? parseSeats(opts.seat) : parseSeats(['claude:proposer', 'codex:critic', 'qwen:builder']);
      const handle = await boardroomCreateRoom({ agenda: opts.agenda, mode: opts.mode, turnMode: opts.turns, seats, rounds: Number(opts.rounds), items: opts.item }, opts.stateDir);
      const chair = await OllamaChair.create(opts.endpoint, { model: opts.model });
      const result = await boardroomRunAndClose(handle, { chair, repoSha: repoSha(process.cwd()) });
      output(result);
      if (result.status === 'failed') process.exitCode = 2;
    });
}
