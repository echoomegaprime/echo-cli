import { stripVTControlCharacters } from 'node:util';
import { ServiceError } from './echo-services-contracts.js';
import { ADVISER_MODELS, AdviceUnavailable, Crew } from './crew.js';
import { throwIfAborted } from './cancellation.js';
import { clip, record } from './tools/util.js';
import { redact } from './workspace.js';

type Host = Partial<Pick<Crew, 'advice' | 'list'>>;
type Provider = keyof typeof ADVISER_MODELS;
type SwarmAdvice = (question:string, signal?:AbortSignal)=>Promise<string>;
const failed = (reason: string) => ({ ok: false, reason });
const help = 'Type /adviseastra, /advisefable or /adviserswarm followed by a question. Only the question is shared.';

function answer(source: string, value: unknown) {
  if (typeof value !== 'string') throw new AdviceUnavailable('The adviser returned no verified answer.');
  const output = redact(stripVTControlCharacters(value))
    .replace(/\b(?:token\s*[:=]\s*|bearer\s+)\S+/gi, '[REDACTED]')
    .replace(/[\p{Cc}\p{Cf}]/gu, c => c === '\n' || c === '\t' ? c : '')
    .trim();
  if (!output) throw new AdviceUnavailable('The adviser returned an empty answer.');
  return { ok: true, untrusted: true, output: clip(output, 12000), source,
    ...(output.length > 12000 ? { truncated: true } : {}) };
}

/** Parse the original JSON/JSONL before redacting only the verified answer.
 * Never expose raw events, parser diagnostics or tool activity to the UI. */
function providerAnswer(provider: Provider, stdout: string) {
  const requested = ADVISER_MODELS[provider];
  const mismatch = new AdviceUnavailable('The adviser did not confirm the requested model or completed turn.');
  if (provider === 'claude') {
    const reply = record(JSON.parse(stdout));
    const models = Object.entries(record(reply.modelUsage))
      .filter(([, usage]) => Number(record(usage).outputTokens) > 0);
    // Token counts establish participation, never which model authored the
    // answer. With helpers, require an explicit primary ID in the result.
    if (reply.is_error !== false || !models.some(([id]) => id === requested) ||
        (reply.model === undefined ? models.length !== 1 : reply.model !== requested)) throw mismatch;
    return answer(requested, reply.result);
  }
  // Codex JSONL may omit model identity. Report the pinned request accurately.
  let final: unknown, completed = false, confirmed = false;
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const event = record(JSON.parse(line)), item = record(event.item);
    if (event.type === 'error' || event.type === 'turn.failed') throw mismatch;
    for (const model of [event.model, item.model, record(event.usage).model]) {
      if (model === undefined) continue;
      if (model !== requested) throw mismatch;
      confirmed = true;
    }
    if (event.type === 'item.completed' && item.type === 'agent_message') final = item.text;
    if (event.type === 'turn.completed') completed = true;
  }
  if (!completed) throw mismatch;
  return answer(confirmed ? requested : requested + ' (requested)', final);
}

/** Explicit terminal input only. Never register this as a model-callable tool. */
export async function advise(line: string, signal?: AbortSignal, host?: Host, swarm?: SwarmAdvice): Promise<Record<string, unknown> | undefined> {
  const match = /^\/advise(astra|fable|r?swarm)(?:\s+([\s\S]*))?$/i.exec(line.trim());
  if (!match) return undefined;
  const name = match[1].toLowerCase().replace(/^rswarm$/, 'swarm'), question = (match[2] ?? '').trim();
  if (!question || /^(?:help$|-)/i.test(question)) return failed(help);
  if (question.length > 7800 || /[\p{Cc}\p{Cf}]/u.test(question.replace(/[\n\r\t]/g, '')) || redact(question) !== question ||
      /vault:\/\/|\$\{vault[.:]|\bbearer\s+\S+|\b(?:token|passphrase)\s*[:=]\s*\S+/i.test(question)) {
    return failed('Use up to 7,800 characters without credentials or control sequences.');
  }
  if (signal?.aborted) return failed('Advice cancelled before submission.');
  let owned: Crew | undefined;
  try {
    if (name === 'swarm') {
      if (!swarm) return failed('Swarm Brain requires explicit interactive approval.');
      const synthesis = await swarm(question,signal);
      throwIfAborted(signal);
      return answer('echo.swarm.ask',synthesis);
    }
    if (host?.list && host.list().filter(job => ['starting', 'running'].includes(job.state)).length >= 4)
      return failed('Crew limit is four active tasks.');
    const crew = host ?? (owned = new Crew(process.cwd()));
    if (!crew.advice) return failed('A governed ESH adviser is unavailable.');
    const provider = name === 'astra' ? 'codex' : 'claude';
    const task = 'Give advice only. Do not run tools, inspect files or perform actions.\n\n' + question;
    const reply = providerAnswer(provider, await crew.advice(provider, task, signal));
    if (signal?.aborted) return failed('Advice interrupted. Check the ESH ledger before retrying.');
    return reply;
  } catch (error) {
    if (error instanceof AdviceUnavailable || error instanceof ServiceError) return failed(error.message);
    if (name === 'swarm') return failed('Swarm Brain unavailable or interrupted. No other adviser was called.');
    return failed('No verified reply. Check the exact model, CLI sign-in and ESH ledger before retrying.');
  } finally {
    await owned?.close();
  }
}
