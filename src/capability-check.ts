/**
 * Echo CLI capability check — calls every served action once and proves five refusals.
 * The report holds only ids, fixed words and HTTP statuses: an answer, an example or an error
 * text can hold private data.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { capabilityRows, type CapabilityRow } from './capabilities.js';
import { SERVICE_ERRORS, type JsonSchema } from './service.js';

interface Verdict {
  readonly result: 'passed' | 'failed' | 'not_tried';
  readonly reason?: 'no_example' | 'no_answer' | 'wrong_status' | 'wrong_answer';
  readonly status?: number;
}

export interface CheckReport {
  readonly ok: boolean;
  readonly counts: Readonly<Record<Verdict['result'], number>>;
  readonly actions: ReadonlyArray<{ readonly id: string } & Verdict>;
  readonly refusals: ReadonlyArray<{ readonly name: string } & Verdict>;
}

interface Answer {
  readonly status: number;
  readonly body: Buffer;
}

interface RefusalCase {
  readonly name: string;
  readonly row: CapabilityRow;
  readonly authorization?: string;
  readonly input: object;
  readonly code: keyof typeof SERVICE_ERRORS;
  readonly field?: string;
}

const UNKNOWN_ACTION = 'echo.cli.no-such-action';
const UNKNOWN_FIELD = 'no_such_field';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseJson = (bytes: Buffer): unknown =>
  JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));

const requiredFields = (row: CapabilityRow) => row.input_schema.required as string[];

// ─── Schema check ──────────────────────────────────────────────────────
function hasType(name: unknown, value: unknown): boolean {
  if (name === 'null') return value === null;
  if (name === 'array') return Array.isArray(value);
  if (name === 'object') return isObject(value);
  if (name === 'integer') return Number.isInteger(value);
  return typeof value === name;
}

/** Knows only the keywords of the output schemas; nothing fits a schema with another one. */
function fits(schema: JsonSchema, value: unknown): boolean {
  return Object.entries(schema).every(([keyword, rule]) => {
    switch (keyword) {
      case 'type': return [rule].flat().some(name => hasType(name, value));
      case 'const': return value === rule;
      case 'required':
        return !isObject(value) || (rule as string[]).every(name => Object.hasOwn(value, name));
      case 'properties':
        return !isObject(value) || Object.entries(rule as Record<string, JsonSchema>)
          .every(([name, field]) => !Object.hasOwn(value, name) || fits(field, value[name]));
      case 'additionalProperties':
        return rule === false && (!isObject(value) || Object.keys(value)
          .every(name => Object.hasOwn(schema.properties ?? {}, name)));
      default: return false;
    }
  });
}

// ─── Examples ──────────────────────────────────────────────────────────
/** The example input per action id. No error repeats the file, not even the one of JSON.parse. */
function readExamples(file: string | undefined, ids: readonly string[]): Map<string, object> {
  const examples = new Map<string, object>();
  if (file === undefined) return examples;
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch {
    throw new Error('The examples file cannot be read');
  }
  let parsed: unknown;
  try {
    parsed = parseJson(bytes);
  } catch {
    throw new Error('The examples file is not valid JSON');
  }
  if (!isObject(parsed)) throw new Error('The examples file must hold one JSON object');
  for (const [id, input] of Object.entries(parsed)) {
    if (!ids.includes(id)) {
      throw new Error('The examples file has a field that is not the id of a served action');
    }
    if (!isObject(input)) throw new Error('Every example must be a JSON object');
    examples.set(id, input);
  }
  return examples;
}

// ─── Requests ──────────────────────────────────────────────────────────
/** The service compares UTF-8 bytes, and fetch takes one character per byte of a header. */
const bearer = (token: string) => Buffer.from(`Bearer ${token}`).toString('latin1');

/** One POST; the result is undefined when no complete answer came within the time limit. */
async function send(
  row: CapabilityRow, authorization: string | undefined, input: object,
): Promise<Answer | undefined> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  // The race ends the wait even if the abort does not reach a body that is still being read.
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('time limit'));
    }, row.timeout_ms);
  });
  const exchange = async (): Promise<Answer> => {
    const response = await fetch(row.target, {
      method: row.method,
      headers: {
        'Content-Type': 'application/json',
        ...(authorization === undefined ? {} : { Authorization: authorization }),
      },
      body: JSON.stringify(input),
      // A followed redirect would resend the token, even to another address.
      redirect: 'manual',
      signal: controller.signal,
    });
    return { status: response.status, body: Buffer.from(await response.arrayBuffer()) };
  };
  try {
    return await Promise.race([exchange(), limit]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function judge(
  answer: Answer | undefined, status: number, accepts: (body: unknown) => boolean,
): Verdict {
  if (!answer) return { result: 'failed', reason: 'no_answer' };
  if (answer.status !== status) {
    return { result: 'failed', reason: 'wrong_status', status: answer.status };
  }
  try {
    if (accepts(parseJson(answer.body))) return { result: 'passed' };
  } catch {
    // A body that is not JSON is a wrong answer too.
  }
  return { result: 'failed', reason: 'wrong_answer', status };
}

/** The five requests a correct service refuses before it calls the gateway. */
function refusalCases(rows: readonly CapabilityRow[], authorization: string): RefusalCase[] {
  const keyless = rows.find(row => row.id === 'echo.cli.config.path')!;
  const needy = rows.find(row => requiredFields(row).length > 0)!;
  const unknown = { ...keyless, target: keyless.target.replace(/[^/]*$/, UNKNOWN_ACTION) };
  return [
    { name: 'no_token', row: keyless, input: {}, code: 'unauthorized' },
    {
      name: 'wrong_token', row: keyless, authorization: bearer(randomUUID()), input: {},
      code: 'unauthorized',
    },
    { name: 'unknown_action', row: unknown, authorization, input: {}, code: 'unknown_action' },
    {
      name: 'missing_field', row: needy, authorization, input: {},
      code: 'missing_input', field: requiredFields(needy)[0],
    },
    {
      name: 'unknown_field', row: keyless, authorization, input: { [UNKNOWN_FIELD]: true },
      code: 'invalid_input', field: UNKNOWN_FIELD,
    },
  ];
}

/** Check a running service. It throws before any request when an argument is bad. */
export async function checkCapabilities(
  baseUrl: string, token: string, examplesFile?: string,
): Promise<CheckReport> {
  if (token.length < 16) {
    throw new Error('Set ECHO_SERVICE_TOKEN to a token of at least 16 characters');
  }
  const rows = capabilityRows(baseUrl);
  const examples = readExamples(examplesFile, rows.map(row => row.id));
  const authorization = bearer(token);

  const actions: Array<{ id: string } & Verdict> = [];
  for (const row of rows) {
    const example = examples.get(row.id);
    if (!example && requiredFields(row).length > 0) {
      actions.push({ id: row.id, result: 'not_tried', reason: 'no_example' });
      continue;
    }
    const answer = await send(row, authorization, example ?? {});
    actions.push({ id: row.id, ...judge(answer, 200, body => fits(row.output_schema, body)) });
  }

  const refusals: Array<{ name: string } & Verdict> = [];
  for (const refusal of refusalCases(rows, authorization)) {
    const { name, code, field } = refusal;
    const answer = await send(refusal.row, refusal.authorization, refusal.input);
    refusals.push({
      name,
      ...judge(answer, SERVICE_ERRORS[code], body => isObject(body) && body.ok === false
        && isObject(body.error) && body.error.code === code
        && (field === undefined || body.error.field === field)),
    });
  }

  const count = (result: Verdict['result']) =>
    actions.filter(action => action.result === result).length;
  return {
    ok: [...actions, ...refusals].every(({ result }) => result === 'passed'),
    counts: { passed: count('passed'), failed: count('failed'), not_tried: count('not_tried') },
    actions,
    refusals,
  };
}
