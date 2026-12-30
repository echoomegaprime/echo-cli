import { redact } from './workspace.js';
import type { Message } from './sessions.js';
import { deadlineSignal } from '../deadline.js';
export type Action = { action: 'list' | 'read'; path: string } | { action: 'search'; query: string } | { action: 'propose'; path: string; content: string } | { action: 'final'; content: string }
  | { action: 'tool'; tool: string; args: Record<string, unknown> } | { action: 'tools'; calls: { tool: string; args: Record<string, unknown> }[] };
export interface Model { next(messages: Message[], signal?: AbortSignal): Promise<Action> }
/** Tool names are registry identifiers, never free text; arguments must be a plain object (validated again per tool). */
export const TOOL_NAME = /^[a-z][a-z0-9_]{1,40}$/;
const TOOL_MAX_CALLS = 4;
const plainArgs = (value: unknown): Record<string, unknown> | null => value === undefined ? {} : value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
function parseToolCall(value: unknown): { tool: string; args: Record<string, unknown> } {
  const c = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const args = plainArgs(c.args);
  if (typeof c.tool !== 'string' || !TOOL_NAME.test(c.tool) || !args) throw new Error('Model tool call needs a tool name and object args');
  return { tool: c.tool, args };
}
/** Ollama structured-output schema for every action, including the two tool shapes. */
export const ACTION_FORMAT = {
  type: 'object', required: ['action'], properties: {
    action: { type: 'string', enum: ['list', 'read', 'search', 'propose', 'final', 'tool', 'tools'] }, path: { type: 'string' }, query: { type: 'string' }, content: { type: 'string' },
    tool: { type: 'string' }, args: { type: 'object' }, calls: { type: 'array', items: { type: 'object', required: ['tool'], properties: { tool: { type: 'string' }, args: { type: 'object' } } } },
  }, additionalProperties: false,
} as const;
export function validateEndpoint(endpoint: string): URL {
  const url = new URL(endpoint);
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Model endpoint must be a credential-free loopback origin');
  return url;
}
export function parseAction(value: unknown): Action {
  if (!value || typeof value !== 'object') throw new Error('Model returned an invalid action');
  const a = value as Record<string, unknown>;
  if (['list', 'read', 'propose'].includes(String(a.action)) && typeof a.path !== 'string') throw new Error('Model action needs a path');
  if (a.action === 'search' && typeof a.query === 'string') return { action: 'search', query: a.query };
  if (a.action === 'read' || a.action === 'list') return { action: a.action, path: a.path as string };
  if (a.action === 'propose' && typeof a.content === 'string') return { action: 'propose', path: a.path as string, content: a.content };
  if (a.action === 'final' && typeof a.content === 'string' && a.content.trim()) return { action: 'final', content: a.content };
  if (a.action === 'tool') return { action: 'tool', ...parseToolCall(a) };
  if (a.action === 'tools') {
    if (!Array.isArray(a.calls) || !a.calls.length || a.calls.length > TOOL_MAX_CALLS) throw new Error(`Model tools action needs 1-${TOOL_MAX_CALLS} calls`);
    return { action: 'tools', calls: a.calls.map(parseToolCall) };
  }
  throw new Error('Model returned an unsupported action');
}
const redactModelText = (text: string): string => text
  .replace(/((?:api[_-]?key|access[_-]?token|secret|password|authorization)\s*[=:]\s*)(["'])(?:\\[\s\S]|(?!\2)[^\\])*\2/gi, '$1$2[REDACTED]$2');
const redactModelValue = (text: string): string => redact(redactModelText(text));
/** Key blocks go first: a quoted value may hold only the BEGIN line of a key split over literals. */
const KEY_BLOCK = /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g;
const SECRET_LABEL =
  String.raw`(?:api[_-]?key|access[_-]?token|secret|password|authorization)\s*[=:]\s*`;
const LABEL = new RegExp(SECRET_LABEL, 'gi');
/** A quoted value goes up to its closing quote, also when that quote is on a later line. */
const QUOTED_VALUE = new RegExp(
  `(${SECRET_LABEL})` + String.raw`("""|'''|["'])`
  + String.raw`(?:(?:\\[^\r\n]|(?!\2)[^\\\r\n])+|(?:(?!\2)[\s\S])+)\2`, 'gi');
/** Set after a label without a value. No plain value starts with a comma, so redact stops there. */
const NO_VALUE = ',￿';
/** The line after a label is not its value: a list item, a heading, another label or a sentence. */
const OWN_LINE =
  /^(?:(?:[-*•]|#+|\d+[.)])[ \t]|\p{Lu}[\p{L}'’-]*(?::(?=\s|$)|,?[ \t]+\S))/u;
/** Marks that close a label in brackets or Markdown, as in (Password:). */
const CLOSING_MARKS = /^[)\]>*_`”’»]+[.,:;!?]*(?=\s|$)/;
/** A single quote inside a word is an apostrophe. */
const QUOTE_MARK: Partial<Record<string, RegExp>> = { '"': /"/, "'": /(?<!\p{L})'|'(?!\p{L})/u };
const VALUE_START = /^[\p{L}\p{N}_#$%&@^~]/u;
/** Text between two quoted parts: no word touches the quote before it or the quote after it. */
const BETWEEN_QUOTES = /^[^\p{L}\p{N}_#$%&@^~][\s\S]*(?<![\p{L}\p{N}_!?.)#$%&@^~])$/u;
/** The quote after a label may also close a quoted label, as in "Password:". In doubt it is a value. */
function closesQuotedLabel(before: string, rest: string): boolean {
  const quote = QUOTE_MARK[rest.charAt(0)];
  if (!quote) return false;
  const label = before.split(quote).at(-1) ?? '', open = before.length - label.length - 1;
  if (open < 0 || /^[\s,;:.!?)\]}+]/.test(label)
    || /[\p{L}\p{N}]/u.test(before.charAt(open - 1))) return false;
  const [next, ...more] = rest.slice(1).split(quote);
  if (!more.length) return !VALUE_START.test(next);
  // A later single quote may be a plural possessive, so it says nothing about this one.
  if (rest.startsWith("'")) return next !== '' && !VALUE_START.test(next);
  return more.length % 2 === 0 && BETWEEN_QUOTES.test(next);
}
function markEmptyLabels(text: string): string {
  return text.replace(LABEL, (label: string, at: number) => {
    const before = text.slice(0, at + label.length), rest = text.slice(before.length);
    const empty = /[\r\n]\s*$/.test(label) && OWN_LINE.test(rest)
      || /[=:]$/.test(label) && CLOSING_MARKS.test(rest) || closesQuotedLabel(before, rest);
    return empty ? label + NO_VALUE : label;
  });
}
/** The last backslash of a value without quotes, which redact leaves when a quote follows it. */
const STRAY_BACKSLASH = new RegExp(
  `(${SECRET_LABEL}` + String.raw`\[REDACTED\])\\(?=["'])`, 'gi');
const redactEnvelopeText = (text: string): string =>
  redact(markEmptyLabels(text).replace(QUOTED_VALUE, '$1$2[REDACTED]$2'))
    .replace(STRAY_BACKSLASH, '$1').replaceAll(NO_VALUE, '');
/** A string in JSON text, together with its field name when it has one. */
const JSON_STRING = /("[^"\\]*(?:\\.[^"\\]*)*"\s*:\s*)?"[^"\\]*(?:\\.[^"\\]*)*"/g;
function redactJsonString(token: string, name = ''): string {
  // A field that is itself named like a credential is hidden by its name.
  const probe = name + '"x"';
  if (redact(probe) !== probe) return redact(token);
  const value = JSON.parse(token.slice(name.length)) as string, clean = redactEnvelopeText(value);
  return clean === value ? token : name + JSON.stringify(clean);
}
/**
 * Redacts the content of a final action. An enhancement is JSON text with a text field: its
 * strings are decoded first, because an escaped line break would read as part of the value before it.
 * A key block that runs over several strings leaves no valid JSON, so it is hidden as plain text.
 */
export function redactFinalContent(content: string, redactPlain = redact): string {
  try {
    const keyless = content.replace(KEY_BLOCK, '[REDACTED PRIVATE KEY]');
    const start = keyless.indexOf('{'), end = keyless.lastIndexOf('}') + 1;
    const json = keyless.slice(start, end), envelope = JSON.parse(json) as { text?: unknown };
    if (typeof envelope.text === 'string') {
      return redactPlain(keyless.slice(0, start)) + json.replace(JSON_STRING, redactJsonString)
        + redactPlain(keyless.slice(end));
    }
  } catch { /* plain text answer */ }
  return redactPlain(content);
}
function redactParsed(value: unknown): unknown {
  if (typeof value === 'string') return redactModelValue(value);
  if (Array.isArray(value)) return value.map(redactParsed);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redactParsed(entry)]));
  return value;
}
export interface LocalAnswered { requested: string; model: string | null; reported: boolean }
export class LocalModel implements Model {
  /** What the endpoint said answered the most recent step; null model means it did not say. */
  last?: LocalAnswered;
  private endpoint: URL;
  constructor(endpoint: string, readonly model: string, private timeoutMs = 120000, private numCtx = 32768) {
    this.endpoint = validateEndpoint(endpoint);
    if (!model || model.length > 150 || /cloud/i.test(model) || [...model].some(c => c.charCodeAt(0) < 32)) throw new Error('Cloud or invalid model names are not supported');
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000) throw new Error('Invalid model timeout');
    if (!Number.isInteger(numCtx) || numCtx < 1024 || numCtx > 1048576) throw new Error('Invalid model context size');
  }
  async models(signal?: AbortSignal): Promise<string[]> {
    const value = await this.request('api/tags', undefined, signal) as { models?: { name: string }[] };
    if (!Array.isArray(value.models)) throw new Error('Local model inventory unavailable');
    return value.models.map(m => m.name).filter(name => typeof name === 'string' && !/cloud/i.test(name));
  }
  private async request(path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
    try {
      const response = await fetch(new URL(path, this.endpoint), {
        method: body ? 'POST' : 'GET', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
        signal: deadlineSignal(this.timeoutMs, signal),
      });
      if (!response.ok) { await response.body?.cancel(); throw new Error(`Local model HTTP ${response.status}`); }
      const reader = response.body?.getReader(); if (!reader) throw new Error('Empty local model response');
      const chunks: Uint8Array[] = []; let size = 0;
      try {
        for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 512000) throw new Error('Local model response limit exceeded'); chunks.push(value); }
      } finally { await reader.cancel(); }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch (error) {
      if (signal?.aborted) throw new Error('Interrupted');
      if (error instanceof Error && /^Local model (?:HTTP|response limit)/.test(error.message)) throw error;
      throw new Error('Local model unavailable, timed out, or returned invalid JSON; no provider fallback was used');
    }
  }
  /** One short classification call (auto model routing): the endpoint must answer with one of `labels`. Anything else throws; callers fall back to their rules. */
  async classify(text: string, labels: readonly string[], signal?: AbortSignal): Promise<string> {
    if (!labels.length || labels.some(l => typeof l !== 'string' || !/^[a-z_]{1,40}$/.test(l))) throw new Error('Invalid classification labels');
    const sample = typeof text === 'string' ? text.slice(0, 4000) : '';
    const response = await this.request('api/chat', { model: this.model, stream: false, think: false,
      format: { type: 'object', required: ['label'], properties: { label: { type: 'string', enum: [...labels] } }, additionalProperties: false },
      options: { temperature: 0, num_predict: 24, num_ctx: Math.min(this.numCtx, 8192) },
      messages: [
        { role: 'system', content: `Classify the user's request into exactly one label from: ${labels.join(', ')}. Reply with JSON {"label":"<label>"} and nothing else.` },
        { role: 'user', content: sample },
      ],
    }, signal) as { message?: { content?: string }; done?: boolean };
    if (!response.done || typeof response.message?.content !== 'string') throw new Error('Local model classification is incomplete');
    let label: unknown;
    try { label = (JSON.parse(response.message.content) as { label?: unknown }).label; } catch { throw new Error('Local model classification is not JSON'); }
    if (typeof label !== 'string' || !labels.includes(label)) throw new Error('Local model classification is not one of the labels');
    return label;
  }
  /** The pinned FORGE gateway serves structured actions on its compatible chat endpoint.
   * Require a complete reply from this exact model before applying the usual action parser. */
  private async forgeAction(messages: Message[], signal?: AbortSignal) {
    // This gateway can otherwise emit XML tool text and a guessed answer in
    // the same response. Never extract or execute a fragment of such a reply.
    const wire = '\nWire format: Emit exactly ONE JSON object matching one allowed action, with no prose, thinking tags, markdown or XML. A tool action must stop immediately after its closing brace. Wait for its real result in the next message. Never generate a result or a second action. Use {"action":"final","content":"..."} for every answer.';
    const input=messages.map((m,i)=>i===0 && m.role==='system'?{...m,content:m.content+wire}:m);
    const reply = await this.request('v1/chat/completions', {
      model:this.model, messages:input, temperature:0, stream:false, max_tokens:4096,
      response_format:{type:'json_schema',json_schema:{name:'echo_code_action',strict:true,schema:ACTION_FORMAT}},
    }, signal) as {model?:unknown;choices?:Array<{finish_reason?:string;message?:{content?:string;role?:string}}>};
    if (reply?.model !== this.model || !Array.isArray(reply.choices) || reply.choices.length!==1 ||
        reply.choices[0]?.finish_reason!=='stop' || reply.choices[0].message?.role!=='assistant')
      throw new Error('FORGE did not confirm a complete reply from the requested model.');
    return {model:reply.model,done:true,message:reply.choices[0].message};
  }
  async next(messages: Message[], signal?: AbortSignal): Promise<Action> {
    if (Buffer.byteLength(JSON.stringify(messages)) > 180000) throw new Error('Context limit reached; start a focused session');
    const response = ['11501','11502'].includes(this.endpoint.port) && this.model === 'huihui_ai/Qwen3.8-abliterated:27b'
      ? await this.forgeAction(messages,signal)
      : await this.request('api/chat', { model: this.model, stream: false, think: false,
          format: ACTION_FORMAT,
          options: { temperature: 0, num_predict: 4096, num_ctx: this.numCtx }, messages,
        }, signal) as { message?: { content?: string }; done?: boolean; model?: unknown };
    if (!response.done || typeof response.message?.content !== 'string') throw new Error('Local model response is incomplete');
    try {
      const parsed = JSON.parse(response.message.content);
      const original = parseAction(parsed);
      const action = original.action === 'propose' ? original
        : original.action === 'final'
          ? { ...original, content: redactFinalContent(original.content, redactModelValue) }
          : parseAction(redactParsed(parsed));
      const reported = typeof response.model === 'string' && response.model.length > 0 && response.model.length <= 150 ? response.model : null;
      this.last = { requested: this.model, model: reported, reported: reported !== null };
      return action;
    }
    catch { throw new Error('Local model returned an invalid action; no tools were executed for that response'); }
  }
}
