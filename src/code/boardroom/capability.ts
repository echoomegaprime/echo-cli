/**
 * Echo SDK capability for Boardroom (Plugin & Artifact Law: every capability
 * ships its SDK cap in the same build).
 *   echo.boardroom.create_room  — open a room (agenda, mode, seats)
 *   echo.boardroom.run_turn     — run one discussion turn / full discussion
 *   echo.boardroom.close_room   — close and return decisions + actions
 * Handlers are transport-agnostic: any Echo SDK host can bind them.
 */
import { join } from 'node:path';
import type { Chair, CliFamily, ParticipantAdapter, RoomConfig, RoomResult, SeatSpec } from './types.js';
import { CLI_FAMILIES } from './types.js';
import { RoomEngine, ScriptedChair } from './engine.js';
import { createAdapter, FakeAdapter } from './adapters.js';
import { discoverEshSeats } from './esh.js';

export const BOARDROOM_CAPABILITY = {
  name: 'echo.boardroom',
  version: '1.0.0',
  methods: {
    'echo.boardroom.create_room': { description: 'Create a boardroom: agenda, mode (brainstorm|board), turn mode, seats (cli + role). Returns availability per seat.', input: ['agenda', 'mode', 'turnMode', 'seats'] },
    'echo.boardroom.run_turn': { description: 'Run the room discussion with the CLIs that are present; unavailable CLIs degrade out.', input: ['room'] },
    'echo.boardroom.close_room': { description: 'Close the room; returns decisions, action items and transcript paths.', input: ['room'] },
  },
} as const;

export interface BoardroomRoomHandle { config: RoomConfig; stateDir: string }

export function buildSeatAdapters(config: RoomConfig, stateDir?: string): Map<string, ParticipantAdapter> {
  const esh = discoverEshSeats();
  const map = new Map<string, ParticipantAdapter>();
  // Prompt files (muse --prompt-file) live under the room state dir —
  // the runtime data location, never a root-drive temp path.
  const promptDir = stateDir ? join(stateDir, 'boardroom-prompts') : undefined;
  for (const seat of config.seats) {
    seat.eshSeat = seat.eshSeat || esh[seat.cli]?.[0];
    map.set(seat.id, createAdapter(seat.cli, { promptDir }));
  }
  return map;
}

export async function boardroomCreateRoom(input: { agenda: string; mode?: RoomConfig['mode']; turnMode?: RoomConfig['turnMode']; seats: SeatSpec[]; rounds?: number; items?: string[] }, stateDir: string): Promise<BoardroomRoomHandle> {
  if (!input.agenda?.trim()) throw new Error('agenda is required');
  if (!input.seats?.length) throw new Error('at least one seat is required');
  for (const s of input.seats) if (!CLI_FAMILIES.includes(s.cli)) throw new Error(`unknown CLI family: ${s.cli}`);
  return { stateDir, config: { agenda: input.agenda, mode: input.mode || 'board', turnMode: input.turnMode || 'round-robin', seats: input.seats, rounds: input.rounds, items: input.items } };
}

export async function boardroomRunAndClose(handle: BoardroomRoomHandle, deps?: { chair?: Chair; adapters?: Map<string, ParticipantAdapter>; repoSha?: string }): Promise<RoomResult> {
  const engine = new RoomEngine({
    stateDir: handle.stateDir,
    chair: deps?.chair || new ScriptedChair(),
    adapters: deps?.adapters || buildSeatAdapters(handle.config, handle.stateDir),
    repoSha: deps?.repoSha,
  });
  return engine.run(handle.config);
}

/** Smoke test: full room lifecycle on fake adapters — no real CLI is invoked. */
export async function boardroomSmoke(stateDir: string): Promise<RoomResult> {
  const adapters = new Map<string, ParticipantAdapter>([
    ['claude-1', new FakeAdapter('claude', () => 'Smoke contribution from Claude.')],
    ['codex-1', new FakeAdapter('codex', () => 'Smoke contribution from Codex.')],
  ] as [string, ParticipantAdapter][]);
  const handle = await boardroomCreateRoom({
    agenda: 'Boardroom smoke test', mode: 'brainstorm',
    seats: [{ id: 'claude-1', cli: 'claude' as CliFamily, role: 'proposer' }, { id: 'codex-1', cli: 'codex' as CliFamily, role: 'critic' }],
  }, stateDir);
  return boardroomRunAndClose(handle, { adapters });
}
