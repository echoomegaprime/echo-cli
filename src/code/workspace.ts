import { Worker } from 'node:worker_threads';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, existsSync, fchmodSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync,
  renameSync, unlinkSync, writeFileSync, fsyncSync
} from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep, dirname } from 'node:path';

const MAX_FILE = 65536;
const BLOCKED = new RegExp(
  String.raw`^(?:\.git|\.git-credentials|\.env(?:rc)?(?:\..*)?|\.ssh|\.aws|\.azure|\.kube`
  + String.raw`|\.codex|\.claude|\.echo(?:-code|-prime)?|\.netrc|\.npmrc|\.pypirc|\.pgpass`
  + String.raw`|node_modules|appdata|credentials?(?:\..*)?|secrets?(?:\..*)?`
  + String.raw`|id_rsa.*|id_ed25519.*|id_ecdsa.*|id_dsa.*|.*\.(?:pem|key|pfx|p12)`
  + String.raw`|AGENTS\.md|CLAUDE\.md)$`, 'i');
export const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const PRIVATE_KEY = /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g;
const SECRET_NAME = '(?:api[_-]?key|access[_-]?token|secret|password|authorization)';
/** Any prefix may stand before these names, but nothing may follow, as in passphrase_hint. */
const RENEWAL_NAME = '(?:refresh[_-]?token|passphrase)';
const ANY_NAME = `(?:${SECRET_NAME}|${RENEWAL_NAME})`;
const SAME_LINE = String.raw`[^\S\r\n]*`;
/** The next entry of a file, which is not the value of an empty name on the line above it. */
const NEXT_ENTRY = String.raw`(?:"(?:\\.|[^"\\\r\n])*"[ \t]*:|'(?:\\.|[^'\\\r\n])*'[ \t]*:`
  + String.raw`|[\w.-]+[ \t]*:(?:\s|$)|[\w.-]*${ANY_NAME}[ \t]*[=:])`;
/** The space before a value. Another credential name with its own value is never the value. */
const RENEWAL_GAP = String.raw`(?:${SAME_LINE}|\s*(?!${NEXT_ENTRY}))`
  + String.raw`(?!["'][^\s"',;}]*${ANY_NAME}["']\s*:)`;
const quotedPatterns = (name: string, gap: string) => ({
  /** A name in quotes, as in JSON: the whole quoted value goes, escaped quotes included. */
  quotedName: new RegExp(
    String.raw`(${name}["']\s*:${gap}(["']))`
    + String.raw`(?:\\(?:\r\n|[\s\S])|(?!\2)[^\\\r\n])+\2`, 'gi'),
  unquotedName: new RegExp(
    String.raw`(${name}\s*[=:]${gap})(["'])`
    + String.raw`(?![\s,;}"'])(?:\\[^\r\n]|(?!\2)[^\\\r\n])+\2`, 'gi'),
  escapedQuotes: new RegExp(
    String.raw`(${name}\s*[=:]${gap})\\(["'])`
    + String.raw`(?:\\(?:\r\n|[\s\S])|(?!\2)[^\\\r\n])+\\\2`, 'gi'),
});
/** Renewal names go first: an empty password above one takes that name as its value. */
const QUOTED_PATTERNS = [
  quotedPatterns(RENEWAL_NAME, RENEWAL_GAP), quotedPatterns(SECRET_NAME, String.raw`\s*`),
];
/** A value without quotes. A backslash is part of it, unless it escapes the quote after it, as in JSON. */
const PLAIN_CHAR = String.raw`(?:[^\s"',;}\\]|\\(?:\\|(?!["'\\])))`;
const PLAIN_VALUE = `${PLAIN_CHAR}+`;
const AUTHORIZATION_SCHEME = new RegExp(
  String.raw`(authorization\s*[=:])[ \t]*(["']?)[ \t]*(?:basic|bearer)\b[ \t]+` + PLAIN_VALUE, 'gi');
const NAMED_SECRET = new RegExp(
  String.raw`(${SECRET_NAME}\s*[=:]\s*)`
  + String.raw`(?!\\["'])(["']?)` + PLAIN_VALUE, 'gi');
/** Another credential name whose own value comes next, with the character that parts it, as in &name= */
const NEXT_NAME = String.raw`(?:\\\\|[^\w.-])?(?<![\w.-])[\w.-]*${ANY_NAME}`
  + String.raw`(?:[ \t]+[=:]|[=:][\s"'])`;
/**
 * After an equals sign the value is on the same line; after a colon it may be on the next one.
 * It ends before another credential name, so that the value of that name is still found.
 */
const NAMED_RENEWAL_SECRET = new RegExp(
  String.raw`(${RENEWAL_NAME}\s*(?:=${SAME_LINE}|:${RENEWAL_GAP}))`
  + String.raw`(?!\\["'])(["']?)(?:(?!${NEXT_NAME})${PLAIN_CHAR})+`, 'gi');
/** No word boundary: the shape is distinct, and an escaped line break may put a letter before it. */
const GITHUB_FINE_GRAINED_TOKEN = /github_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59,}/g;
/** Not inside a word, as in task_test_, but directly after an escaped line break or tab, as in JSON. */
const STRIPE_OR_SLACK_TOKEN = new RegExp(
  String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))`
  + String.raw`(?:sk_(?:live|test)_[A-Za-z0-9]{16,}|xox[abopsr]-[A-Za-z0-9-]{10,})`, 'g');
const REFERENCE = String.raw`\$\{[^\s{}]*\}`;
/** Inside single quotes, plain or escaped, opened before the scheme. The limits bound the search. */
const IN_SINGLE_QUOTES = String.raw`(?:(?<![\w\\])'[^'\r\n]{0,400}://[^\s/]{0,400}(?<!\\)`
  + String.raw`|\\'[^'\r\n]{0,400}://[^\s/]{0,400}\\)`;
/**
 * An apostrophe is legal in a login. Inside single quotes it ends the address, unless it is escaped,
 * doubled, written as '\'' for a shell, or directly before a letter or digit.
 */
const LOGIN_APOSTROPHE = String.raw`(?:(?<!${IN_SINGLE_QUOTES})'`
  + String.raw`|(?<=${IN_SINGLE_QUOTES})'(?:(?:\\')?'|(?=\w)))`;
/** The colon in a reference with a default value, as in compose files, does not end the user name. */
const LOGIN_USER = String.raw`(?:${REFERENCE}|(?!${REFERENCE})[^\s/?#:"'\x60]`
  + `|${LOGIN_APOSTROPHE})*`;
/** Text up to another at sign, which shows that the login did not end at the one before it. */
const LOGIN_REST = String.raw`(?:[^\s/?#@"'\x60\\]|${LOGIN_APOSTROPHE})*@`;
/**
 * The login of an address with a password, up to the last at sign before the path. Not a login: an
 * opening bracket (IPv6 or the marker), a port before a query with a named value, or only a
 * variable as the password.
 */
const ADDRESS_LOGIN = new RegExp(
  String.raw`(?<=[a-z\d+.-]://)(?!\[)${LOGIN_USER}:`
  + String.raw`(?!\$\{[a-z_][\w.]*\}@(?!${LOGIN_REST})|\d{1,5}\?[^\s@=]+=)`
  + String.raw`(?:[^\s/"'\x60]|${LOGIN_APOSTROPHE})(?:[^\s/@"'\x60]|${LOGIN_APOSTROPHE})*@`
  + `(?:${LOGIN_REST})*`, 'gi');
export function redact(text: string): string {
  // Key blocks go first: a quoted value may hold only the BEGIN line of a key split over literals.
  text = text.replace(PRIVATE_KEY, '[REDACTED PRIVATE KEY]');
  // Before the named values: a user called password would take the host along with its value.
  text = text.replace(ADDRESS_LOGIN, '[REDACTED]@');
  for (const { quotedName, unquotedName, escapedQuotes } of QUOTED_PATTERNS) {
    text = text.replace(quotedName, '$1[REDACTED]$2')
      .replace(unquotedName, '$1$2[REDACTED]$2')
      .replace(escapedQuotes, '$1\\$2[REDACTED]\\$2');
  }
  return text.replace(AUTHORIZATION_SCHEME, '$1 $2[REDACTED]')
    .replace(NAMED_RENEWAL_SECRET, '$1$2[REDACTED]')
    .replace(NAMED_SECRET, '$1$2[REDACTED]')
    .replace(GITHUB_FINE_GRAINED_TOKEN, '[REDACTED]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, '[REDACTED]')
    .replace(STRIPE_OR_SLACK_TOKEN, '[REDACTED]')
    .replace(PRIVATE_KEY, '[REDACTED PRIVATE KEY]');
}
type RedactionSpan = { startLine: number; extraLines: number };
function redactionSpans(text: string): RedactionSpan[] {
  const keySpans: { start: number; end: number }[] = [];
  const spans: RedactionSpan[] = [];
  const addMatches = (pattern: RegExp, skip: (start: number, end: number) => boolean) => {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const end = match.index + match[0].length;
      if (!skip(match.index, end)) {
        // Group 1 is the text before the value, which redact keeps together with its line breaks.
        const valueStart = match.index + match[1].length;
        const extraLines = (text.slice(valueStart, end).match(/\r\n|\r|\n/g) ?? []).length;
        const startLine = text.slice(0, valueStart).split(/\r\n|\r|\n/).length;
        if (extraLines) spans.push({ startLine, extraLines });
      }
      if (!match[0].length) pattern.lastIndex++;
    }
  };
  PRIVATE_KEY.lastIndex = 0;
  let key: RegExpExecArray | null;
  while ((key = PRIVATE_KEY.exec(text)) !== null) {
    const end = key.index + key[0].length;
    keySpans.push({ start: key.index, end });
    const extraLines = (key[0].match(/\r\n|\r|\n/g) ?? []).length;
    if (extraLines) spans.push({ startLine: text.slice(0, key.index).split(/\r\n|\r|\n/).length, extraLines });
    if (!key[0].length) PRIVATE_KEY.lastIndex++;
  }
  const inKey = (start: number, end: number) => keySpans.some(span => start < span.end && end > span.start);
  for (const { quotedName, unquotedName, escapedQuotes } of QUOTED_PATTERNS) {
    addMatches(quotedName, inKey);
    addMatches(unquotedName, inKey);
    addMatches(escapedQuotes, inKey);
  }
  return spans.sort((a, b) => a.startLine - b.startLine);
}
function originalLineNumber(redactedLine: number, spans: RedactionSpan[]): number {
  let originalLine = redactedLine;
  for (const span of spans) {
    if (originalLine > span.startLine) originalLine += span.extraLines;
  }
  return originalLine;
}
const MAX_EXCERPT = 400;
/** The start of the line, or a window around the first match when it ends beyond that start. */
function excerpt(line: string, query: string): string {
  const at = line.indexOf(query);
  if (at + query.length <= MAX_EXCERPT) return line.slice(0, MAX_EXCERPT);
  const centered = at - Math.floor((MAX_EXCERPT - query.length) / 2);
  const start = Math.min(centered, line.length - MAX_EXCERPT);
  return line.slice(start, start + MAX_EXCERPT);
}
export interface Proposal {
  id: string; path: string; before: string | null; beforeHash: string | null;
  after: string; afterHash: string; status: 'pending' | 'applying' | 'applied' | 'reverting' | 'reverted' | 'rejected';
}

/** Follows links; the missing end of a path is kept below its nearest existing parent. */
function realPath(path: string): string {
  try { return realpathSync(path); }
  catch {
    const parent = dirname(path);
    return parent === path ? path : join(realPath(parent), basename(path));
  }
}

/** Node puts the absolute host path in its error text, so only the relative path is passed on. */
function onDisk<T>(path: string, work: () => T): T {
  try { return work(); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const reason = code === 'ENOENT' ? 'No such file or folder'
      : code === 'ENOTDIR' ? 'Not a folder' : `File system error ${code ?? 'unknown'}`;
    throw new Error(`${reason}: ${path}`);
  }
}

/** Application boundary only; this is not an operating-system sandbox. */
export class Workspace {
  readonly root: string;
  constructor(root: string, private excluded: string[] = []) {
    this.root = realpathSync(resolve(root));
    if (!lstatSync(this.root).isDirectory()) throw new Error('Workspace must be a directory');
    this.excluded = excluded.map(p => resolve(p));
  }
  /** Resolved on every check, because an excluded directory may be created after the start. */
  private isExcluded(target: string): boolean {
    return this.excluded.some(path => [path, realPath(path)]
      .some(p => target === p || target.startsWith(p + sep)));
  }
  private target(path: string): string {
    if (typeof path !== 'string' || !path || path.length > 1000 || isAbsolute(path) || path.includes(':') || [...path].some(c => c.charCodeAt(0) < 32) || /^[\\/]/.test(path)) throw new Error('Invalid relative path');
    const parts = path.replace(/\\/g, '/').split('/');
    if (parts.some(p => p === '..' || BLOCKED.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p) || /[ .]$/.test(p) && p !== '.')) throw new Error('Protected path');
    const target = resolve(this.root, ...parts);
    const rel = relative(this.root, target);
    if (rel.startsWith('..' + sep) || rel === '..' || isAbsolute(rel) || this.isExcluded(target)) {
      throw new Error('Path outside allowed workspace');
    }
    let current = this.root;
    for (const part of relative(this.root, target).split(sep).filter(Boolean)) {
      current = join(current, part);
      // existsSync follows links, so it would miss a link whose destination does not exist.
      const stat = onDisk(path, () => lstatSync(current, { throwIfNoEntry: false }));
      if (stat?.isSymbolicLink() || stat?.isFile() && stat.nlink > 1) {
        throw new Error('Linked paths are not allowed');
      }
      // Nothing can exist below a missing entry or a file.
      if (!stat?.isDirectory()) break;
    }
    return target;
  }
  canonicalPath(path: string): string { return this.target(path); }
  private raw(path: string): string {
    const target = this.target(path), stat = onDisk(path, () => lstatSync(target));
    if (!stat.isFile() || stat.size > MAX_FILE) throw new Error('File is not bounded text');
    const content = onDisk(path, () => readFileSync(target));
    if (content.includes(0)) throw new Error('Binary file refused');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content);
  }
  read(path: string): string { return redact(this.raw(path)); }
  private names(path: string): string[] {
    const target = this.target(path);
    return onDisk(path, () => readdirSync(target)).sort().filter(name => {
      try { const p = path === '.' ? name : `${path}/${name}`; this.target(p); return true; } catch { return false; }
    });
  }
  list(path = '.'): string[] {
    return this.names(path).slice(0, 150);
  }
  search(query: string): { path: string; line: number; text: string }[] {
    if (typeof query !== 'string' || !query || query.length > 200) {
      throw new Error('Search query must contain 1-200 literal characters');
    }
    const hits: { path: string; line: number; text: string }[] = []; let visited = 0;
    const walk = (dir: string, depth: number) => {
      if (depth > 6 || visited >= 500 || hits.length >= 40) return;
      for (const name of this.names(dir)) {
        if (++visited > 500 || hits.length >= 40) break;
        const path = dir === '.' ? name : `${dir}/${name}`;
        try {
          if (lstatSync(this.target(path)).isDirectory()) walk(path, depth + 1);
          else {
            const raw = this.raw(path);
            const redacted = redact(raw);
            const spans = redactionSpans(raw);
            redacted.split('\n').forEach((line, i) => {
              if (hits.length >= 40 || !line.includes(query)) return;
              const text = excerpt(line, query);
              hits.push({ path, line: originalLineNumber(i + 1, spans), text });
            });
          }
        } catch { /* Protected, binary and oversized entries are omitted. */ }
      }
    };
    walk('.', 0); return hits;
  }
  /** Reuse the same protected traversal away from the terminal event loop. The
   * deadline covers worker startup, filesystem reads and credential filtering. */
  async searchAsync(query: string, signal?: AbortSignal): Promise<ReturnType<Workspace['search']>> {
    if (signal?.aborted) throw new DOMException('Workspace search interrupted.', 'AbortError');
    if (typeof query !== 'string' || !query || query.length > 200)
      throw new Error('Search query must contain 1-200 literal characters');
    const source = import.meta.url.endsWith('.ts');
    const unavailable = 'Workspace search unavailable. List a directory or read a known file.';
    let worker: Worker;
    try {
      const entry=new URL(source ? './workspace-search.ts' : './workspace-search.js', import.meta.url);
      // Node 20 workers do not reliably inherit TS loaders. This fixed bootstrap is for
      // source checkouts only. Installed builds load the compiled worker directly.
      const bootstrap="import {workerData} from 'node:worker_threads'; const {tsImport}=await import(workerData.loader); await tsImport(workerData.entry,workerData.entry);";
      worker = new Worker(source ? new URL('data:text/javascript,'+encodeURIComponent(bootstrap)) : entry, {
        workerData: { root:this.root, excluded:this.excluded, query, entry:entry.href,
          loader:source ? import.meta.resolve('tsx/esm/api') : undefined },
        execArgv: [], env: {}, resourceLimits: { maxOldGenerationSizeMb:128 },
      });
    } catch { throw new Error(unavailable); }
    return new Promise((resolve,reject)=>{
      let settled=false;
      const finish=(error?:Error,hits?:ReturnType<Workspace['search']>)=>{
        if (settled) return;
        settled=true;
        clearTimeout(timer);
        signal?.removeEventListener('abort',cancel);
        worker.unref();
        void worker.terminate().catch(()=>undefined);
        if (error) reject(error);
        else if (hits) resolve(hits);
        else reject(new Error(unavailable));
      };
      const cancel=()=>finish(new DOMException('Workspace search interrupted.', 'AbortError'));
      const timer=setTimeout(()=>finish(new DOMException(
        'Workspace search timed out. Results are unknown. List a directory or read a known file.', 'TimeoutError'
      )),8000);
      worker.once('error',()=>finish(new Error(unavailable)));
      worker.once('exit',()=>finish(new Error(unavailable)));
      worker.once('message',hits=>finish(undefined,hits));
      signal?.addEventListener('abort',cancel,{once:true});
      if (signal?.aborted) cancel();
    });
  }
  propose(path: string, content: string): Proposal {
    const target = this.target(path);
    if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_FILE || content.includes('\0')) throw new Error('Invalid proposed text');
    const before = existsSync(target) ? this.raw(path) : null;
    if (redact(content) !== content || before !== null && redact(before) !== before) throw new Error('Potential secret in edit; review outside the agent');
    const parent = dirname(target);
    const stat = onDisk(relative(this.root, parent), () => lstatSync(parent, { throwIfNoEntry: false }));
    if (!stat?.isDirectory()) throw new Error('Parent directory must already exist');
    return { id: randomUUID(), path, before, beforeHash: before === null ? null : hash(before), after: content, afterHash: hash(content), status: 'pending' };
  }
  currentHash(path: string): string | null { return existsSync(this.target(path)) ? hash(this.raw(path)) : null; }
  apply(proposal: Proposal, revert = false): void {
    if (hash(proposal.after) !== proposal.afterHash || (proposal.before === null ? null : hash(proposal.before)) !== proposal.beforeHash) throw new Error('Proposal integrity failed');
    const expected = revert ? proposal.afterHash : proposal.beforeHash;
    if (this.currentHash(proposal.path) !== expected) throw new Error('File changed since review; refusing to overwrite');
    const target = this.target(proposal.path), text = revert ? proposal.before : proposal.after;
    if (text === null) { unlinkSync(target); return; }
    const temp = join(dirname(target), `.echo-code-${randomUUID()}.tmp`);
    let fd: number | undefined;
    try {
      const mode = existsSync(target) ? lstatSync(target).mode & 0o777 : undefined;
      fd = openSync(temp, 'wx', mode ?? 0o600);
      // The umask strips bits from the mode given to openSync, so an existing file's mode is set again.
      if (mode !== undefined) fchmodSync(fd, mode);
      writeFileSync(fd, text, 'utf8'); fsyncSync(fd); closeSync(fd); fd = undefined;
      if (this.currentHash(proposal.path) !== expected) throw new Error('File changed during approval');
      renameSync(temp, target);
    } finally { if (fd !== undefined) closeSync(fd); if (existsSync(temp)) unlinkSync(temp); }
  }
}
