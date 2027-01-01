/**
 * Post-reply claim check (truthfulness layer, Commander directive 2026-11-04: "hallucinations cut to a minimum").
 *
 * Finds the concrete, checkable tokens in a reply - hex ids, UUIDs, URLs, numbers with units, file paths,
 * run/job/ticket ids - and asks one question of each: does this exact value appear anywhere in what the
 * model was actually given this turn (the user's message, tool results, provided context)? A value that
 * does not is `unverified`: the UI marks it and a debug event counts it. This never proves a claim true; it
 * only flags the ones Echo could not have read from evidence. Prose is not judged.
 */
export type ClaimKind = 'uuid' | 'hex' | 'url' | 'path' | 'quantity' | 'id';
export interface Claim { kind: ClaimKind; value: string; start: number; end: number }
export interface ClaimReport { total: number; verified: number; unverified: Claim[]; byKind: Partial<Record<ClaimKind, { total: number; unverified: number }>> }

const UNITS = [
  '%|ms|µs|ns|s|sec|secs|seconds?|min|mins|minutes?|h|hr|hrs|hours?|days?|weeks?|months?|years?',
  'GB|MB|KB|TB|GiB|MiB|KiB|TiB|B|bytes?|tokens?|rows?|files?|lines?|requests?|errors?',
  'failures?|calls?|items?|users?|nodes?|cores?|units?|GHz|MHz|fps|rpm|kg|lb|lbs|km|mi|m|cm|mm',
  '°[CF]|USD|EUR',
].join('|');
const PER = 'ms|s|secs?|seconds?|mins?|minutes?|h|hrs?|hours?|days?|wk|weeks?|mo|months?|yr|years?';
const MONEY = String.raw`(?<![\w.])(?:\$|USD ?|€|£)\s?\d[\d,]*`;
const COUNT = String.raw`(?<![\w.])\d[\d,]*(?:\.\d+)?\s?(?:${UNITS})`;
const RATE_AMOUNT = [
  String.raw`${MONEY}(?:\.\d+)?[A-Za-z]*`,
  String.raw`(?=\d)(?<![A-Za-z_\\/][\w.-]*)${COUNT}`, // not inside a path such as logs/24h/day
].join('|');
/** What may not follow a rate: the rest of a longer word, or of a path that ends in a file name. */
const RATE_TAIL = String.raw`[.-]?\w|[\\/][\w.\\/-]*\.\w`;
const ORDINARY_SLASH_EXPRESSIONS = new Set([
  'and/or', 'either/or', 'he/she', 'she/he', 'him/her', 'his/her', 'yes/no', 'n/a', '24/7',
]);
const PRODUCT_NAMES = new Set([
  'Node.js', 'Next.js', 'Vue.js', 'React.js', 'Express.js', 'Nuxt.js', 'Three.js', 'D3.js',
]);
const ID_PREFIX = 'esh|run|job|req|request|incident|ticket|build|evt|op|task';
/** What shows that a product name is part of a path or of a longer name such as Node.js.map. */
const NAME_TAIL = /^(?:[\\/]|[.-]\w)/;

const PATTERNS: { kind: ClaimKind; re: RegExp }[] = [
  { kind: 'url', re: /\bhttps?:\/\/[^\s<>()"'`\]]+/g },
  { kind: 'uuid', re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  {
    kind: 'id',
    // An id has a digit after its prefix: `task-oriented` is an ordinary word.
    re: new RegExp(
      String.raw`\b(?:${ID_PREFIX})[_-](?=[a-z]*\d)(?:\d{8,14}[_-])?[0-9a-z]{6,32}\b`
        + String.raw`|(?<![\w/])#\d{3,7}\b`, 'gi',
    ),
  },
  { kind: 'hex', re: /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{10,64}\b/gi },
  // Rates go before paths, which would otherwise take the `tokens/s` of `99 tokens/s`.
  { kind: 'quantity', re: new RegExp(`(?:${RATE_AMOUNT})/(?:${PER})(?!${RATE_TAIL})`, 'g') },
  { kind: 'path', re: /(?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|\/)?(?:[\w.-]+[\\/])+[\w.-]+(?:\.\w{1,8})?\b|(?<![\w/.-])[\w-]+\.(?:ts|tsx|js|mjs|cjs|py|rs|go|java|kt|cs|cpp|c|h|rb|php|sh|ps1|sql|css|html|json|yaml|yml|toml|md|txt|log|service|conf|ini|env|lock|csv|xml)\b/g },
  {
    kind: 'quantity',
    // The suffix of a whole amount follows a digit: `$5,and` is $5.
    re: new RegExp(
      String.raw`${MONEY}(?:\.\d+[A-Za-z]*|(?<!,)[A-Za-z]*\b)|${COUNT}(?![\w-])`, 'g',
    ),
  },
];
const CONTROL = /[\u0000-\u001f\u007f]/g; // eslint-disable-line no-control-regex

export function extractClaims(text: string): Claim[] {
  if (typeof text !== 'string' || !text) return [];
  const taken: boolean[] = new Array(text.length).fill(false);
  const claims: Claim[] = [];
  for (const { kind, re } of PATTERNS) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const value = m[0].replace(/[.,;:!?)*]+$/, ''); // `*` closes Markdown emphasis
      if (!value || value.length < 2) continue;
      const start = m.index, end = start + value.length;
      if (kind === 'quantity' && /^\d{4}$/.test(value.trim())) continue; // bare years are not quantities
      if (kind === 'path' && !/[\\/]|\.\w{1,8}$/.test(value)) continue;
      if (kind === 'path' && /^(?:e\.g|i\.e|etc|vs|v\d|\d+(?:\.\d+)+)$/i.test(value)) continue;
      if (kind === 'path' && ORDINARY_SLASH_EXPRESSIONS.has(value.toLowerCase())
        && !/[\\/]/.test(text[start - 1] ?? '') && !/[\\/]/.test(text[end] ?? '')) continue;
      if (kind === 'path' && PRODUCT_NAMES.has(value)
        && text[start - 1] !== '\\' && !NAME_TAIL.test(text.slice(end, end + 2))) continue;
      let overlap = false;
      for (let i = start; i < end; i++) if (taken[i]) { overlap = true; break; }
      if (overlap) continue;
      for (let i = start; i < end; i++) taken[i] = true;
      claims.push({ kind, value, start, end });
    }
  }
  return claims.sort((a, b) => a.start - b.start);
}

const norm = (s: string) => s.toLowerCase().replace(/\\/g, '/').replace(/[.,;:!?)]+$/, '');
const digits = (s: string) => s.replace(/[^\d.]/g, '').replace(/\.$/, '');
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * True when `name` is in the corpus and not only as part of a longer name; `joins` extends it to the
 * left and `tail` to the right.
 */
const hasWhole = (corpus: string, name: string, joins: string, tail = '\\w') => {
  const before = name.startsWith('/') ? '' : `(?<!${joins})`; // a rooted path may follow a host name
  return new RegExp(`${before}${escapeRegExp(name)}(?!${tail})`).test(corpus);
};
/** Reads JSON text: a doubled backslash is one path separator, and `\n`, `\t` and `\r` are spaces. */
const readJsonEscapes = (s: string) =>
  s.replace(/\\[\\ntr]/g, escape => escape === '\\\\' ? '/' : ' ');
/** True when JSON text holds the Windows path itself or a longer path that continues below it. */
const hasWindowsPath = (json: string, path: string) =>
  hasWhole(readJsonEscapes(json), norm(path), '[\\w.-]', '[.-]*\\w');
/** Spaces out the leading numbers of a compact JSON list, whose commas separate values and never group digits. */
const separateListValues = (s: string) =>
  s.replace(/\[[-+.\de,]+(?:\]|,(?=[^\s\d]))/g, list => list.replace(/,/g, ', '));
const normalizeGroupedNumbers = (s: string) =>
  separateListValues(s)
    .replace(/(?<![\d.,])([1-9]\d{0,2}(?:,\d{3})+)(?!\d)/g, value => value.replace(/,/g, ''));

/** True when the claim's value can be read from the evidence corpus (case-insensitive; paths also by basename; quantities by their number). */
export function supported(claim: Claim, corpus: string): boolean {
  if (!corpus) return false;
  const value = norm(claim.value);
  if (claim.kind === 'path') {
    if (hasWhole(corpus, value, '[\\w-]')) return true;
    const base = value.split('/').filter(Boolean).at(-1);
    return !!base && base.includes('.') && hasWhole(corpus, base, '[\\w-]');
  }
  if (claim.kind === 'quantity') {
    const n = digits(claim.value.replace(/,/g, ''));
    if (!n) return false;
    // Zeros at the end of a decimal part do not change the number: 12.50 is 12.5 and 12.00 is 12.
    const number = n.includes('.') ? n.replace(/\.?0+$/, '') : n;
    const zeros = number.includes('.') ? '0*' : '(?:\\.0+)?';
    const re = new RegExp(`(?<![\\d.])${escapeRegExp(number)}${zeros}(?!\\d|\\.\\d)`);
    return re.test(normalizeGroupedNumbers(corpus));
  }
  if (claim.kind === 'id' && value.startsWith('#')) return new RegExp(`(?<![\\w])${escapeRegExp(value.slice(1))}(?![\\w])`).test(corpus);
  if (claim.kind === 'id') return hasWhole(corpus, value, '\\w');
  return corpus.includes(value);
}

/** True when one evidence item supports the claim under the same normalization used by checkClaims. */
export function supportsClaim(claim: Claim, evidence: string): boolean {
  if (typeof evidence !== 'string' || !evidence) return false;
  const given = evidence.toLowerCase();
  const plain = (s: string) => s.replace(/\\/g, '/').replace(CONTROL, ' ');
  const corpus = plain(given);
  const unescaped = plain(given.replace(/\\[ntr]/g, ' '));
  return supported(claim, corpus)
    || (!claim.value.startsWith('#') && supported(claim, unescaped))
    || (claim.kind === 'path' && claim.value.includes('\\') && hasWindowsPath(given, claim.value));
}

/** Checks every claim in `answer` against the texts the model was given this turn. Counts are safe to log; `unverified` carries the values for the UI only. */
export function checkClaims(answer: string, context: readonly string[]): ClaimReport {
  const given = context.filter(c => typeof c === 'string').join('\n').toLowerCase();
  const claims = extractClaims(answer);
  const byKind: ClaimReport['byKind'] = {};
  const unverified: Claim[] = [];
  for (const claim of claims) {
    const entry = (byKind[claim.kind] ??= { total: 0, unverified: 0 });
    entry.total++;
    const found = supportsClaim(claim, given);
    if (!found) { entry.unverified++; unverified.push(claim); }
  }
  return { total: claims.length, verified: claims.length - unverified.length, unverified, byKind };
}
