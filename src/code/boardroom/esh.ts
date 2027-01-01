/**
 * Read-only ESH awareness: if an ESH seat exists for a CLI family, the room
 * attributes that seat's turns with the seat identity. Never writes to ESH,
 * never fails when ESH is absent.
 */
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { CliFamily } from './types.js';

const SEAT_PATTERNS: [RegExp, CliFamily][] = [
  [/^claude/, 'claude'], [/^codex/, 'codex'], [/^muse/, 'muse'],
  [/^gemini/, 'gemini'], [/^grok/, 'grok'], [/^qwen/, 'qwen'],
  [/^opencode/, 'opencode'], [/^copilot/, 'copilot'],
];

export function eshMailboxDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const dirs: string[] = [];
  if (env.ESH_HOME) dirs.push(join(env.ESH_HOME, 'mailbox'));
  dirs.push(join(homedir(), '.echo', 'esh', 'mailbox'));
  return dirs;
}

/** Map of CLI family -> ESH seat ids found on this machine (may be empty). */
export function discoverEshSeats(dirs: string[] = eshMailboxDirs()): Partial<Record<CliFamily, string[]>> {
  const found: Partial<Record<CliFamily, string[]>> = {};
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    let entries: string[] = [];
    try { entries = readdirSync(dir); } catch { continue; }
    for (const seat of entries) {
      for (const [pattern, family] of SEAT_PATTERNS) {
        if (pattern.test(seat)) { (found[family] ||= []).push(seat); break; }
      }
    }
  }
  return found;
}
