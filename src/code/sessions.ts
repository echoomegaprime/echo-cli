import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Workspace, redact } from './workspace.js';
import type { Proposal } from './workspace.js';
import type { MemoryCheckpoint } from './continuity.js';
export { previewProposal } from './review.js';

export interface Message { role: 'user' | 'assistant' | 'system'; content: string }
export interface Session {
  version: 1; id: string; workspace: string; model: string; createdAt: string;
  status: 'idle' | 'running' | 'completed' | 'pending_approval' | 'failed' | 'step_limit' | 'interrupted';
  messages: Message[]; proposals: Proposal[]; checkpoints?: MemoryCheckpoint[];
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** The credential names that redact knows. */
const CREDENTIAL = '(?:api[_-]?key|access[_-]?token|secret|password|authorization)';
const CREDENTIAL_FIELD = new RegExp(`${CREDENTIAL}$`, 'i');
const OPERATOR = String.raw`\s*[=:]+>?\s*`;
/** The end of a name in quotes, as in config["name"] = or 'name' =>, escaped quotes included. */
const NAME_END = String.raw`\\*["']\]?`;
/** An assignment up to and including the quote after it: name, backslashes, quote. */
const ASSIGNED = new RegExp(
  String.raw`(${CREDENTIAL}(?:${NAME_END})?${OPERATOR})(\\*)("""|'''|["']|\x60(?!\x60))`, 'gi');
/** A number after a quoted name, as in JSON text; redact knows only quoted values there. */
const NUMBER = new RegExp(
  String.raw`(${CREDENTIAL}${NAME_END}${OPERATOR})-?\d[^\s"'\\,;}\]]*`, 'gi');
/** Every quote with its backslashes, except an apostrophe inside a word. */
const QUOTE = /(?<!\\)(\\*)("""|'''|`{3}|["`]|(?<!\w)'|'(?!\w)|(?<=\b[bfru]{1,2})')/gi;
const STRING_PREFIX = /(?:^|\W)[bfru]{1,2}$/i;
const WORD_START = /^[\w#$%&@^~]/;
const WORD_END = /[\p{L}\p{N}_!?.)#$%&@^~]$/u;
/** What may follow a label without looking like a value: closing marks only. */
const AFTER_LABEL = /^[)\]>/.:?!*]*(?=[\s"'`,;}]|$)(?!\s*(?:basic|bearer)\b)/i;
/** A name that starts a block, as in `class Secret:`. Three quotes below it are a docstring. */
const BLOCK_NAME = /\w\s*:\s*\n\s*$/;
const PRIVATE_KEY = /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g;
/** The heading that runTurn puts before the JSON text of a read result. */
const READ_RESULT = 'UNTRUSTED TOOL RESULT (read):\n';
interface Quote { at: number; escapes: number; mark: string; opens: boolean; closes: boolean }
function quotesIn(text: string): Quote[] {
  return [...text.matchAll(QUOTE)].map(match => {
    const start = match.index ?? 0, end = start + match[0].length;
    const before = text.slice(Math.max(0, start - 3), start);
    return {
      at: start + match[1].length, escapes: match[1].length, mark: match[2],
      opens: STRING_PREFIX.test(before) || !WORD_END.test(before),
      closes: !WORD_START.test(text.slice(end, end + 1)),
    };
  });
}
/** Pairs the quotes: one right after a word opens nothing, one right before a word closes nothing. */
function endsOpen(quotes: Quote[]): boolean {
  return quotes.reduce<boolean>((open, quote) => open ? !quote.closes : quote.opens, false);
}
const redactPart = (text: string): string => redact(text).replace(NUMBER, '$1[REDACTED]');
/**
 * In decoded text redact stops at the first space of a quoted value, so whole values go before it.
 * The quote after an assignment may also close a label such as "Password: ". That is assumed only
 * when the quotes on both sides pair up that way. redact then still sees the text after the label,
 * as part of the assignment, unless only closing marks follow. In doubt the text is a value, but
 * not when that would take whole lines and the label was opened on its own line.
 */
function redactText(text: string): string {
  const source = text.replace(PRIVATE_KEY, '[REDACTED PRIVATE KEY]');
  const quotes = quotesIn(source);
  let safe = '', part = '', at = 0, closed = -1;
  for (const match of source.matchAll(ASSIGNED)) {
    const depth = match[2].length, mark = match[3];
    const start = (match.index ?? 0) + match[1].length, from = start + depth + mark.length;
    if (start < closed || mark.length === 3 && BLOCK_NAME.test(match[1])) continue;
    // Backslashes double with each level of quoting, so a deeper quote has more left over.
    const level = (quote: Quote) => quote.escapes % (2 * depth + 2);
    const same = quotes.filter(quote => quote.mark === mark && level(quote) === depth);
    const after = same.filter(quote => quote.at >= from);
    const end = quotes.find(quote =>
      quote.at >= from && quote.mark.startsWith(mark) && level(quote) <= depth);
    // A value without a closing quote ends with its line.
    const line = source.indexOf('\n', from);
    const stop = end ? end.at - level(end) : line < 0 ? source.length : line;
    const labelEnds = AFTER_LABEL.test(source.slice(from));
    const before = same.filter(quote => quote.at < start);
    const lineStart = source.lastIndexOf('\n', start);
    const takesLines = labelEnds && source.slice(from, stop).includes('\n') &&
      endsOpen(before.filter(quote => quote.at > lineStart));
    // A quote that ended the previous value and follows an assignment opens a value as well.
    if (start !== closed && endsOpen(before) &&
        !WORD_START.test(source.slice(from, from + 1)) &&
        (takesLines || after[0]?.opens !== false && !endsOpen(after))) {
      if (labelEnds) {
        safe += redactPart(part + source.slice(at, start));
        part = ''; at = start;
      }
      continue;
    }
    if (stop === from) continue;
    const next = end ? end.at + mark.length : stop;
    part += source.slice(at, start) + source.slice(start, from) + '[REDACTED]'
      + source.slice(stop, next);
    at = next; closed = stop;
  }
  return safe + redactPart(part + source.slice(at));
}
/** Redacts parsed JSON per field, so it stays valid JSON; empty and boolean values stay. */
export function redactFields(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(redactFields);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    redactText(key),
    CREDENTIAL_FIELD.test(key) && item && item !== true ? '[REDACTED]' : redactFields(item),
  ]));
}
export class SessionStore {
  readonly directory: string;
  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (lstatSync(directory).isSymbolicLink()) throw new Error('Linked session directory refused');
    this.directory = realpathSync(resolve(directory));
  }
  private path(id: string) {
    if (!UUID.test(id)) throw new Error('Invalid session ID');
    const path = join(this.directory, `${id}.json`);
    if (existsSync(path) && (lstatSync(path).isSymbolicLink() || lstatSync(path).nlink > 1)) throw new Error('Linked session refused');
    return path;
  }
  save(session: Session) {
    const path = this.path(session.id), text = JSON.stringify(session, null, 2);
    if (Buffer.byteLength(text) > 4 * 1024 * 1024) throw new Error('Session size limit reached');
    const temp = `${path}.${randomUUID()}.tmp`; let fd: number | undefined;
    try {
      fd = openSync(temp, 'wx', 0o600); writeFileSync(fd, text); fsyncSync(fd); closeSync(fd); fd = undefined;
      renameSync(temp, path);
    } finally { if (fd !== undefined) closeSync(fd); if (existsSync(temp)) unlinkSync(temp); }
  }
  create(workspace: string, model: string): Session {
    const session: Session = { version: 1, id: randomUUID(), workspace: realpathSync(workspace), model, createdAt: new Date().toISOString(), status: 'idle', messages: [], proposals: [] };
    this.save(session); return session;
  }
  get(id: string): Session {
    const path = this.path(id);
    if (lstatSync(path).size > 4 * 1024 * 1024) throw new Error('Session exceeds limit');
    const session = JSON.parse(readFileSync(path, 'utf8')) as Session;
    if (session.version !== 1 || session.id !== id || !Array.isArray(session.messages) || !Array.isArray(session.proposals)) throw new Error('Unsupported or corrupt session');
    return session;
  }
  list() {
    const names = readdirSync(this.directory);
    return names.filter(n => n.endsWith('.json') && UUID.test(n.slice(0, -5))).flatMap(n => {
      try {
        const s = this.get(n.slice(0, -5));
        const pending = s.proposals.filter(p => p.status === 'pending').length;
        return [{ id: s.id, workspace: s.workspace, model: s.model, status: s.status, pending }];
      } catch { return []; } // One refused file must not hide the healthy sessions.
    });
  }
  append(id: string, message: Message) {
    const s = this.get(id);
    let content = message.content;
    const heading = content.startsWith(READ_RESULT) ? READ_RESULT : '';
    try {
      const parsed: unknown = JSON.parse(content.slice(heading.length));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && (heading ||
          typeof (parsed as Record<string, unknown>).action === 'string' &&
          typeof (parsed as Record<string, unknown>).content === 'string')) {
        content = heading + JSON.stringify(redactFields(parsed));
      } else {
        content = redact(content);
      }
    } catch {
      content = redact(content);
    }
    s.messages.push({ role: message.role, content }); this.save(s);
  }
  addProposal(id: string, proposal: Proposal) {
    const s = this.get(id); if (s.proposals.length >= 100) throw new Error('Proposal limit reached');
    s.proposals.push(proposal); this.save(s);
  }
  lease(id: string): () => void {
    const path = `${this.path(id)}.lock`;
    try { const fd = openSync(path, 'wx', 0o600); writeFileSync(fd, String(process.pid)); closeSync(fd); }
    catch { throw new Error('Session busy or has an interrupted lease; inspect with recover'); }
    return () => unlinkSync(path);
  }
  private edit(id: string, proposalId: string, ws: Workspace, revert: boolean) {
    const release = this.lease(id);
    try {
      const s = this.get(id);
      if (s.workspace !== ws.root) throw new Error('Session workspace mismatch');
      const p = s.proposals.find(p => p.id === proposalId);
      if (!p || p.status !== (revert ? 'applied' : 'pending')) throw new Error('Proposal is not in the required pending/applied state');
      p.status = revert ? 'reverting' : 'applying'; this.save(s);
      try { ws.apply(p, revert); }
      catch (error) { p.status = revert ? 'applied' : 'pending'; this.save(s); throw error; }
      p.status = revert ? 'reverted' : 'applied';
      if (!revert && s.status === 'pending_approval' &&
          !s.proposals.some(proposal => proposal.status === 'pending')) s.status = 'completed';
      this.save(s);
    } finally { release(); }
  }
  approve(id: string, proposalId: string, ws: Workspace) { this.edit(id, proposalId, ws, false); }
  revert(id: string, proposalId: string, ws: Workspace) { this.edit(id, proposalId, ws, true); }
  reject(id: string, proposalId: string, ws: Workspace): { status: 'rejected'; alreadyRejected: boolean } {
    const release = this.lease(id);
    try {
      const s = this.get(id);
      if (s.workspace !== ws.root) throw new Error('Session workspace mismatch');
      const p = s.proposals.find(p => p.id === proposalId);
      if (!p) throw new Error('Proposal not found');
      if (p.status === 'rejected') return { status: 'rejected', alreadyRejected: true };
      if (p.status !== 'pending') throw new Error('Only a pending proposal can be rejected');
      // Rejection updates only the atomic session journal, never workspace content.
      p.status = 'rejected';
      if (s.status === 'pending_approval' && !s.proposals.some(proposal => proposal.status === 'pending')) s.status = 'completed';
      this.save(s);
      return { status: 'rejected', alreadyRejected: false };
    } finally { release(); }
  }
  recover(id: string, ws: Workspace) {
    const lock = `${this.path(id)}.lock`;
    if (existsSync(lock)) {
      const pid = Number(readFileSync(lock, 'utf8'));
      if (!Number.isInteger(pid) || pid <= 0) throw new Error('Malformed lease; manual owner review required');
      try { process.kill(pid, 0); throw new Error('Lease owner is still running'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
      unlinkSync(lock);
    }
    const release = this.lease(id);
    try {
      const s = this.get(id); if (s.workspace !== ws.root) throw new Error('Session workspace mismatch');
      for (const p of s.proposals.filter(p => p.status === 'applying' || p.status === 'reverting')) {
        const actual = ws.currentHash(p.path);
        const wasReverting = p.status === 'reverting';
        if (actual === p.afterHash) p.status = 'applied';
        else if (actual === p.beforeHash) p.status = wasReverting ? 'reverted' : 'pending';
        else throw new Error('Interrupted edit conflicts with current file; manual review required');
      }
      if (s.status === 'running') s.status = 'interrupted';
      else if (s.status === 'pending_approval' &&
          !s.proposals.some(proposal => proposal.status === 'pending')) s.status = 'completed';
      this.save(s); return s;
    } finally { release(); }
  }
}
