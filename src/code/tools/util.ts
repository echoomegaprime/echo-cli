import { createHash } from 'node:crypto';
import { redact } from '../workspace.js';
import type { ParamSpec, ToolArgs } from './types.js';
import { ToolRefused } from './types.js';

export const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const str = (value: unknown, max = 2000): string => typeof value === 'string' ? clip(value, max) : typeof value === 'number' ? String(value) : '';
export const redactedStr = (value: unknown, max = 2000): string => typeof value === 'string' ? clip(redact(value), max) : typeof value === 'number' ? String(value) : '';
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  let kept = text.slice(0, max);
  // A character of two units that lies across the cut is left out whole, never split in half.
  if ((text.codePointAt(kept.length - 1) ?? 0) > 0xffff) kept = kept.slice(0, -1);
  return `${kept}…[truncated ${text.length - kept.length} chars]`;
}
export const stamp = (now: () => number) => new Date(now()).toISOString();
/** A credential-shaped argument key is refused before any tool runs; credential values are never model inputs. */
const SECRET_KEY = /(?:secret|password|passphrase|api[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key|authorization|credential)/i;
export function refuseSecrets(args: ToolArgs): void {
  const walk = (value: unknown, depth: number): void => {
    if (depth > 6 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(v => walk(v, depth + 1)); return; }
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) throw new ToolRefused('Credential-shaped arguments are refused; credentials are never model inputs. Use the isolated Vault form.');
      walk(item, depth + 1);
    }
  };
  walk(args, 0);
}
/** Checks declared parameters only: unknown keys, wrong types and oversized strings are refused. */
export function validateArgs(params: Record<string, ParamSpec>, args: unknown): ToolArgs {
  const input = record(args);
  if (JSON.stringify(input).length > 16384) throw new ToolRefused('Tool arguments exceed 16 KB');
  for (const key of Object.keys(input)) if (!(key in params)) throw new ToolRefused(`Unknown argument "${key}"`);
  const out: ToolArgs = {};
  for (const [key, spec] of Object.entries(params)) {
    const value = input[key];
    if (value === undefined || value === null) { if (spec.required) throw new ToolRefused(`Argument "${key}" is required`); continue; }
    if (spec.type === 'string') {
      if (typeof value !== 'string' || !value.trim()) throw new ToolRefused(`Argument "${key}" must be a non-empty string`);
      if (value.length > (spec.max ?? 2000)) throw new ToolRefused(`Argument "${key}" exceeds ${spec.max ?? 2000} characters`);
      if ([...value].some(c => c.charCodeAt(0) < 32 && c !== '\n' && c !== '\t')) throw new ToolRefused(`Argument "${key}" contains control characters`);
      if (spec.enum && !spec.enum.includes(value)) throw new ToolRefused(`Argument "${key}" must be one of ${spec.enum.join(', ')}`);
      out[key] = value.trim();
    } else if (spec.type === 'integer') {
      const n = typeof value === 'string' && /^\d{1,6}$/.test(value) ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < (spec.min ?? 1) || n > (spec.max ?? 100)) throw new ToolRefused(`Argument "${key}" must be an integer between ${spec.min ?? 1} and ${spec.max ?? 100}`);
      out[key] = n;
    } else {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ToolRefused(`Argument "${key}" must be an object`);
      if (JSON.stringify(value).length > (spec.max ?? 8192)) throw new ToolRefused(`Argument "${key}" exceeds ${spec.max ?? 8192} bytes`);
      out[key] = value;
    }
  }
  return out;
}
function sorted(value: unknown, preserveStrings = false): unknown {
  if (Array.isArray(value)) return value.map(item => sorted(item, preserveStrings));
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value as object).sort().map(k => [k, sorted((value as Record<string, unknown>)[k], preserveStrings)]));
  return typeof value === 'string' ? preserveStrings ? value : value.trim().replace(/\s+/g, ' ').toLowerCase() : value;
}
/**
 * Tools, or single `tool.argument` entries, whose strings change meaning with letter case
 * (URLs, plugin input, units: MW / mW, exact document ids, skill reference file names).
 */
const EXACT_ARGS: ReadonlySet<string> = new Set([
  'web_fetch', 'mcp_plugins', 'wolfram', 'echo_knowledge.doc_id', 'skills.file',
]);
/** Cache / dedupe key: EXACT_ARGS strings are kept verbatim; all other strings are folded. */
export const argsKey = (tool: string, args: ToolArgs): string => {
  const exact = (key: string) => EXACT_ARGS.has(tool) || EXACT_ARGS.has(`${tool}.${key}`);
  const entries = Object.keys(args).sort().map(key => [key, sorted(args[key], exact(key))]);
  return createHash('sha256')
    .update(`${tool}\n${JSON.stringify(Object.fromEntries(entries))}`).digest('hex');
};
/** Keys whose values are kept verbatim when a result is compacted for the model: a source must stay citable. */
const VERBATIM = /^(?:url|source|link|href|doc_id|id|path|request_id|sha256|fetched_at|retrieved_at|provider|date)$/i;
const NAMED_SECRET_KEY = new RegExp(
  String.raw`(?:password|passphrase|secret|authorization|(?:api|private)[_-]?key`
  + String.raw`|secret[_-]?(?:access[_-]?)?key|(?:access|refresh)[_-]?token)$`, 'i');
/** Objects with more fields than this may lose fields when the result is over budget. */
const WIDE = 60;
/** Field limits tried for wide objects, once shorter strings and lists are not enough. */
const FIELD_LIMITS = [WIDE, 45, 30, 20, 12, 8, 5, 3, 2, 1, 0];
/**
 * Objects that already lost fields here: the name of the added field and the number it states.
 * Kept beside the objects, because a tool's own field may look exactly like the added one.
 */
const lost = new WeakMap<object, { name: string; count: number }>();
/** `room` counts down by at most the JSON length of the output; below 0 the output is incomplete. */
interface Limits { perString: number; perArray: number; perObject: number; room: number }
function clipInto(text: string, max: number, limits: Limits): string {
  const out = clip(text, max);
  limits.room -= out.length + 2;
  return out;
}
function shrink(value: unknown, limits: Limits, depth: number): unknown {
  const { perString, perArray, perObject } = limits;
  if (depth > 8) return '[depth limit]';
  if (typeof value === 'string') return clipInto(value, perString, limits);
  if (Array.isArray(value)) {
    const items: unknown[] = [];
    for (const item of value.slice(0, perArray)) {
      if (limits.room < 0) break;
      limits.room -= 1;
      items.push(shrink(item, limits, depth + 1));
    }
    return items.length < value.length ? [...items, `…[${value.length - items.length} more items omitted]`] : items;
  }
  if (value && typeof value === 'object') {
    const before = lost.get(value);
    const keys = Object.keys(value).filter(key => key !== before?.name);
    const total = keys.length + (before?.count ?? 0);
    const kept = total > WIDE ? keys.slice(0, perObject) : keys;
    const entries: Array<[string, unknown]> = [];
    for (const key of kept) {
      if (limits.room < 0) break;
      const item = (value as Record<string, unknown>)[key];
      if (item !== undefined) limits.room -= key.length + 4;
      entries.push([key, VERBATIM.test(key) && typeof item === 'string'
        ? clipInto(item, 2048, limits) : shrink(item, limits, depth + 1)]);
    }
    const count = total - kept.length;
    if (!count) return Object.fromEntries(entries);
    let name = before?.name ?? 'omitted_fields';
    while (keys.includes(name)) name += '_';
    const out = Object.fromEntries([...entries, [name, `…[${count} more fields omitted]`]]);
    lost.set(out, { name, count });
    return out;
  }
  return value;
}
/** Token-budgeted rendering for the model: long strings are clipped, arrays bounded, source URLs kept verbatim. */
export function compact(value: unknown, budgetChars: number): unknown {
  // Each attempt stops as soon as its output is over budget, however large the value is.
  const attempt = (perString: number, perArray: number, perObject: number) => {
    const limits: Limits = { perString, perArray, perObject, room: budgetChars };
    const out = shrink(value, limits, 0);
    return limits.room >= 0 && JSON.stringify(out).length <= budgetChars ? { out } : undefined;
  };
  const render = (perObject: number) => {
    let perString = Math.max(200, Math.floor(budgetChars / 2)), perArray = Infinity;
    let found = attempt(perString, perArray, perObject);
    while (!found && (perString > 80 || perArray > 3)) {
      perString = Math.max(80, Math.floor(perString / 2));
      perArray = perArray === Infinity ? 20 : Math.max(3, Math.floor(perArray / 2));
      found = attempt(perString, perArray, perObject);
    }
    return found;
  };
  let found = render(Infinity);
  if (!found) {
    // Find how many fields fit at the shortest strings, then give those fields the most room.
    const limit = FIELD_LIMITS.find(count => attempt(80, 3, count));
    if (limit !== undefined) found = render(limit);
  }
  if (found) return found.out;
  const smallest: Limits = { perString: 80, perArray: 3, perObject: WIDE, room: Infinity };
  const text = JSON.stringify(shrink(value, smallest, 0));
  return { truncated: true, excerpt: clip(text, budgetChars - 60) };
}
/** The value itself when its JSON text fits the budget; only a larger one is shortened by `compact`. */
export const fitted = (value: unknown, budgetChars: number): unknown =>
  JSON.stringify(value).length <= budgetChars ? value : compact(value, budgetChars);
/** Hides texts under a credential name, also in lists; an object in them is judged by its own names. */
function redactField(key: string, item: unknown): unknown {
  if (!NAMED_SECRET_KEY.test(key)) return redactDeep(item);
  if (Array.isArray(item)) return item.map(entry => redactField(key, entry));
  return typeof item === 'string' && item.length > 0 ? '[REDACTED]' : redactDeep(item);
}
/** Deep-redacts every string in a result (API keys, bearer tokens, private keys) before it is stored, shown or sent. */
export function redactDeep(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (typeof value === 'object') {
    const out = Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redactField(key, item)]));
    const before = lost.get(value);
    if (before) lost.set(out, before); // the copy still lacks the fields that compact dropped
    return out;
  }
  return value;
}
export const errorText = (error: unknown): string => redact(error instanceof Error ? error.message : 'Tool failed').slice(0, 600);
/** Collects every `url`/`source` string in a result (for the honest end-of-turn summary). */
export function sources(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 8 || !value || typeof value !== 'object') return out;
  if (Array.isArray(value)) { value.forEach(v => sources(v, out, depth + 1)); return out; }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (/^(?:url|source)$/i.test(key) && typeof item === 'string' && /^https?:\/\//.test(item) && !out.includes(item) && out.length < 40) out.push(item);
    else sources(item, out, depth + 1);
  }
  return out;
}
/** RFC 1918/6890 and other non-global ranges; v4-mapped, NAT64 and 6to4 addresses are judged by the embedded v4. */
export function isGlobalIp(ip: string): boolean {
  const v4 = (text: string): number[] | null => { const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text); if (!m) return null; const o = m.slice(1).map(Number); return o.every(n => n <= 255) ? o : null; };
  const octets = v4(ip);
  if (octets) {
    const [a, b, c] = octets;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) return false;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  const text = ip.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!text.includes(':')) return false;
  const mapped = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(text);
  if (mapped) return isGlobalIp(mapped[1]);
  // A dotted IPv4 tail is two hex groups; rewrite it so every spelling of an address is judged alike.
  const dotted = /:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(text), tail = dotted ? v4(dotted[1]) : null;
  if (dotted && !tail) return false;
  const groups = expandV6(tail ? `${text.slice(0, dotted!.index)}:${(tail[0] * 256 + tail[1]).toString(16)}:${(tail[2] * 256 + tail[3]).toString(16)}` : text);
  if (!groups) return false;                                // unparseable is never treated as public
  const values = groups.map(g => parseInt(g, 16)), [first, second] = values;
  const embedded = (at: number) => isGlobalIp([values[at] >> 8, values[at] & 255, values[at + 1] >> 8, values[at + 1] & 255].join('.'));
  // 64:ff9b::/96 is the well-known NAT64 prefix; the rest of 64:ff9b::/32 (incl. local-use 64:ff9b:1::/48) is refused.
  if (first === 0x64 && second === 0xff9b) return values.slice(2, 6).every(v => v === 0) && embedded(6);
  if (first === 0x2002) return embedded(1);                 // 6to4
  if (first === 0) return false;                            // ::/8 incl. unspecified and loopback
  if ((first & 0xfe00) === 0xfc00) return false;            // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return false;            // fe80::/10 link local
  if ((first & 0xffc0) === 0xfec0) return false;            // fec0::/10 site local (deprecated)
  if ((first & 0xff00) === 0xff00) return false;            // ff00::/8 multicast
  if (first === 0x2001 && second === 0x0db8) return false;  // 2001:db8::/32 documentation
  return true;
}
function expandV6(text: string): string[] | null {
  const parts = text.split('::');
  if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(':') : [], tail = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (parts.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array<string>(parts.length === 2 ? missing : 0).fill('0'), ...tail];
  return groups.length === 8 && groups.every(g => /^[0-9a-f]{1,4}$/.test(g)) ? groups : null;
}
