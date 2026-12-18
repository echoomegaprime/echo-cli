/**
 * Boardroom transcripts: append-only JSONL plus a readable Markdown rendering,
 * stored under the ECHO Code state dir (repo runtime-data convention — the
 * SessionStore pattern; never a root-drive or repo-tree location).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TurnRecord } from './types.js';

export class TranscriptWriter {
  readonly dir: string;
  readonly jsonlPath: string;
  readonly mdPath: string;
  private records: TurnRecord[] = [];
  constructor(stateDir: string, roomId: string, title: string) {
    this.dir = join(stateDir, 'boardroom', roomId);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.jsonlPath = join(this.dir, 'transcript.jsonl');
    this.mdPath = join(this.dir, 'transcript.md');
    if (!existsSync(this.mdPath)) writeFileSync(this.mdPath, `# Boardroom ${roomId}\n\n${title}\n`, { mode: 0o600 });
  }
  append(record: TurnRecord): void {
    this.records.push(record);
    appendFileSync(this.jsonlPath, JSON.stringify(record) + '\n', { mode: 0o600 });
    const who = record.kind === 'chair' ? 'Echo (chair)' : `${record.speaker}${record.eshSeat ? ` [esh:${record.eshSeat}]` : ''}${record.role ? ` — ${record.role}` : ''}`;
    appendFileSync(this.mdPath, `\n## ${record.seq}. ${who} · ${record.phase} · ${record.ts}\n\n${record.text}\n`);
  }
  all(): TurnRecord[] { return [...this.records]; }
}

export function readTranscript(jsonlPath: string): TurnRecord[] {
  if (!existsSync(jsonlPath)) return [];
  return readFileSync(jsonlPath, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as TurnRecord);
}

export function renderTranscriptText(records: TurnRecord[], maxChars = 24_000): string {
  const lines = records.map(r => `[${r.speaker}${r.role ? `/${r.role}` : ''} · ${r.phase}] ${r.text}`);
  const text = lines.join('\n\n');
  return text.length <= maxChars ? text : '…(earlier turns trimmed)…\n\n' + text.slice(text.length - maxChars);
}
