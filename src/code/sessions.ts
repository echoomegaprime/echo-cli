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
const ASSIGNMENT = CREDENTIAL + OPERATOR;
/** An assignment whose name may be in quotes, as in config["name"] = or 'name' =>. */
const NAMED = CREDENTIAL + String.raw`(?:["']\]?)?` + OPERATOR;
/**
 * Either an assignment with its whole quoted value (groups 1 and 2), or any other quoted text on
 * one line (group 3). The second form pairs the quotes, so the quote that closes a label such as
 * "Password: " does not count as the start of a value. It never spans a quoted assignment, and a
 * quote right before a word does not close it.
 */
const QUOTED = new RegExp(
  String.raw`(${NAMED})("""|'''|["'\x60])`
  + String.raw`(?:\\[\s\S]|(?!\2|${ASSIGNMENT}\2)[^\\])+\2`
  + String.raw`|(?<![\w\\])[bfru]{0,2}(["'\x60])(?:\\.|(?!\3|${NAMED}(?!\3)["'\x60]`
  + String.raw`|${CREDENTIAL}\3\]?${OPERATOR}["'\x60])[^\\\r\n])*\3(?![\w#$%&@^~])`, 'gi');
const LABEL = new RegExp(NAMED + String.raw`["'\x60]$`, 'i');
const PRIVATE_KEY = /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g;
/**
 * In decoded text redact stops at the first space of a quoted value, so whole values go before it.
 * It runs separately on the text before and after the end of a quoted label, which has no value.
 */
function redactText(text: string): string {
  const source = text.replace(PRIVATE_KEY, '[REDACTED PRIVATE KEY]');
  let safe = '', part = '', at = 0;
  for (const match of source.matchAll(QUOTED)) {
    const start = match.index ?? 0, end = start + match[0].length;
    if (match[1]) {
      part += `${source.slice(at, start)}${match[1]}${match[2]}[REDACTED]${match[2]}`;
      at = end;
    } else if (LABEL.test(match[0])) {
      safe += redact(part + source.slice(at, end - 1));
      part = ''; at = end - 1;
    }
  }
  return safe + redact(part + source.slice(at));
}
/** Redacts parsed JSON per field, so it stays valid JSON; empty and boolean values stay. */
function redactFields(value: unknown): unknown {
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
  list() { return readdirSync(this.directory).filter(n => n.endsWith('.json') && UUID.test(n.slice(0, -5))).map(n => { const s = this.get(n.slice(0, -5)); return { id: s.id, workspace: s.workspace, model: s.model, status: s.status, pending: s.proposals.filter(p => p.status === 'pending').length }; }); }
  append(id: string, message: Message) {
    const s = this.get(id);
    let content = message.content;
    try {
      const parsed: unknown = JSON.parse(content);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) &&
          typeof (parsed as Record<string, unknown>).action === 'string' &&
          typeof (parsed as Record<string, unknown>).content === 'string') {
        content = JSON.stringify(redactFields(parsed));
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
