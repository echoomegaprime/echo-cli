/**
 * Echo CLI service — the read-only actions of `echo` for other programs on this computer.
 * Listens on 127.0.0.1 only. Without the service token it answers only GET /v1/health, which
 * tells the version and the number of actions. It logs nothing: addresses, headers and bodies
 * can hold credentials.
 */
import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Server as NetServer, type AddressInfo, type Socket } from 'node:net';
import { EchoApiError, EchoClient } from './client.js';
import {
  config, configEntryForDisplay, getApiKey, getGatewayUrl, safeConfigStore,
} from './config.js';
import { CLI_MANIFEST } from './manifest.js';
import { PACKAGE_VERSION } from './version.js';

const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 65536;
/** Milliseconds a stop leaves for the last bytes of a call that has reached its end. */
const STOP_MARGIN = 500;
/** The defaults of `echo serve`; `echo capabilities` describes a service that runs with them. */
export const DEFAULT_PORT = 47320;
export const DEFAULT_TIME_LIMIT = 20000;
export const DEFAULT_BASE_URL = `http://${HOST}:${DEFAULT_PORT}`;

export interface ServiceOptions {
  readonly port: number;
  /** Milliseconds for one request, from its arrival and including its body. */
  readonly timeLimit: number;
  readonly token: string;
  readonly apiKey?: string;
  readonly gateway?: string;
}

/** Every error code of the service with its HTTP status. */
export const SERVICE_ERRORS = {
  invalid_input: 400,
  missing_input: 400,
  unauthorized: 401,
  not_found: 404,
  unknown_action: 404,
  method_not_allowed: 405,
  body_too_large: 413,
  upstream_error: 502,
  not_configured: 503,
  time_limit: 504,
} as const;

/** An error answer. Its message is always a text of this file, never one of the gateway. */
class Refusal extends Error {
  readonly status: number;

  constructor(
    readonly code: keyof typeof SERVICE_ERRORS,
    message: string,
    readonly detail: { field?: string; upstreamStatus?: number } = {},
  ) {
    super(message);
    this.status = SERVICE_ERRORS[code];
  }
}

const unauthorized = () =>
  new Refusal('unauthorized', 'A valid service token is required');
const methodNotAllowed = () =>
  new Refusal('method_not_allowed', 'This method is not allowed here');
const timeLimitPassed = () =>
  new Refusal('time_limit', 'The call did not finish within the time limit');

// ─── Input fields ──────────────────────────────────────────────────────
/** A JSON Schema of draft 2020-12. */
export type JsonSchema = Readonly<Record<string, unknown>>;

/** One rule in two forms: the schema tells other programs what the check accepts. */
interface Rule {
  readonly schema: JsonSchema;
  readonly accepts: (value: unknown) => boolean;
}

interface Field extends Rule {
  readonly name: string;
  readonly required: boolean;
}

/** The input after its check: an action reads only the fields it lists. */
interface Input {
  readonly query: string;
  readonly key: string;
  readonly task: string;
  readonly engineId: string;
  readonly deploymentId: string;
  readonly jobId: string;
  readonly buildId: string;
  readonly compoundId: string;
  readonly limit?: number;
  readonly sources?: string[];
  readonly domain?: string;
  readonly category?: string;
  readonly status?: string;
  readonly period?: string;
}

const CONFIG_KEYS = [
  'apiKey', 'gatewayUrl', 'defaultDomain', 'defaultPersonality', 'outputFormat', 'verbose',
];
const SOURCES = ['engines', 'knowledge', 'brain'];
const JOB_STATUSES = ['pending', 'running', 'completed', 'failed'];
const PERIODS = ['today', 'week', 'month'];

const NOT_BLANK = '\\S';
/** A dot segment would change the request path, and encodeURIComponent keeps it as it is. */
const DOT_SEGMENTS = ['.', '..'];

const TEXT: Rule = {
  schema: { type: 'string', pattern: NOT_BLANK },
  accepts: value => typeof value === 'string' && new RegExp(NOT_BLANK, 'u').test(value),
};
const ID: Rule = {
  schema: { ...TEXT.schema, not: { enum: DOT_SEGMENTS } },
  accepts: value => TEXT.accepts(value) && !DOT_SEGMENTS.includes(value as string),
};
const wholeNumber = (minimum: number, maximum: number): Rule => ({
  schema: { type: 'integer', minimum, maximum },
  accepts: value => Number.isInteger(value)
    && (value as number) >= minimum && (value as number) <= maximum,
});
const oneOf = (words: readonly string[]): Rule => ({
  schema: { type: 'string', enum: words },
  accepts: value => typeof value === 'string' && words.includes(value),
});
const someOf = (words: readonly string[]): Rule => {
  const item = oneOf(words);
  return {
    schema: { type: 'array', minItems: 1, items: item.schema },
    accepts: value => Array.isArray(value) && value.length > 0 && value.every(item.accepts),
  };
};

const required = (name: string, rule = TEXT): Field => ({ name, required: true, ...rule });
const optional = (name: string, rule = TEXT): Field => ({ name, required: false, ...rule });
const LIMIT = optional('limit', wholeNumber(1, 1000));

// ─── Offered actions ───────────────────────────────────────────────────
interface ServedAction {
  readonly needsKey: boolean;
  readonly input: readonly Field[];
  /** The schema of `data` in the success answer. */
  readonly data: JsonSchema;
  readonly run: (input: Input, client: () => EchoClient) => unknown;
}

/** This repository does not define what the gateway answers, so any JSON value is possible. */
const GATEWAY_DATA: JsonSchema = {};

const local = (
  data: JsonSchema,
  run: (input: Input) => unknown,
  ...input: Field[]
): ServedAction => ({ needsKey: false, input, data, run });

const gateway = (
  call: (client: EchoClient, input: Input) => Promise<unknown>,
  ...input: Field[]
): ServedAction => ({
  needsKey: true,
  input,
  data: GATEWAY_DATA,
  run: (values, client) => call(client(), values),
});

/** The calls and defaults are those of the commands in src/index.ts. */
const ACTIONS = new Map<string, ServedAction>(Object.entries({
  'config.get': local(
    { type: ['string', 'boolean', 'object', 'null'] },
    ({ key }) => key === undefined
      ? safeConfigStore(config.store)
      : configEntryForDisplay(config.store, key),
    optional('key', oneOf(CONFIG_KEYS)),
  ),
  'config.path': local({ type: 'string' }, () => config.path),
  manifest: local(
    {
      type: 'object',
      properties: { manifestVersion: { type: 'string' }, actions: { type: 'array' } },
      required: ['manifestVersion', 'actions'],
    },
    () => CLI_MANIFEST,
  ),
  plans: {
    needsKey: false,
    input: [],
    data: GATEWAY_DATA,
    run: (_input: Input, client: () => EchoClient) => client().publicRequest('/auth/plans'),
  },
  status: gateway(client => client.health()),
  'engine.list': gateway(client => client.engineDomains()),
  'engine.search': gateway(
    (client, { query, limit = 10 }) => client.engineSearch(query, limit),
    required('query'), LIMIT,
  ),
  'engine.info': gateway(
    (client, { engineId }) => client.engineGet(engineId),
    required('engineId', ID),
  ),
  'engine.status': gateway(client => client.engineStats()),
  'knowledge.search': gateway(
    (client, { query, limit = 5 }) => client.knowledgeSearch(query, limit),
    required('query'), LIMIT,
  ),
  'knowledge.categories': gateway(client => client.knowledgeCategories()),
  'brain.search': gateway(
    (client, { query, limit = 10 }) => client.brainSearch(query, limit),
    required('query'), LIMIT,
  ),
  'brain.recall': gateway((client, { key }) => client.brainRecall(key), required('key')),
  'brain.stats': gateway(client => client.brainStats()),
  'doctrine.list': gateway(
    (client, { domain }) => client.doctrineList(domain),
    optional('domain'),
  ),
  'doctrine.providers': gateway(client => client.doctrineProviders()),
  search: gateway(
    (client, { query, sources = SOURCES, limit = 5 }) => client.search(query, sources, limit),
    required('query'), optional('sources', someOf(SOURCES)), LIMIT,
  ),
  'tools.search': gateway(
    (client, { query, category, limit = 10 }) => client.toolSearch(query, category, limit),
    required('query'), optional('category'), LIMIT,
  ),
  'tools.list': gateway(
    (client, { category }) => client.toolList(category),
    optional('category'),
  ),
  'tools.chains': gateway(client => client.toolChains()),
  'tools.recommend': gateway((client, { task }) => client.toolRecommend(task), required('task')),
  'tools.stats': gateway(client => client.toolStats()),
  'bots.templates': gateway(client => client.botTemplates()),
  'bots.list': gateway(client => client.botList()),
  'bots.logs': gateway(
    (client, { deploymentId }) => client.botLogs(deploymentId),
    required('deploymentId', ID),
  ),
  'scrapers.templates': gateway(client => client.scraperTemplates()),
  'scrapers.jobs': gateway(
    (client, { status }) => client.scraperJobs(status),
    optional('status', oneOf(JOB_STATUSES)),
  ),
  'scrapers.results': gateway(
    (client, { jobId }) => client.scraperResults(jobId),
    required('jobId', ID),
  ),
  'dashboard.usage': gateway(
    (client, { period = 'today' }) => client.dashboardUsage(period),
    optional('period', oneOf(PERIODS)),
  ),
  'dashboard.tenants': gateway(client => client.dashboardTenants()),
  'dashboard.audit': gateway((client, { limit = 50 }) => client.dashboardAudit(limit), LIMIT),
  'worker.list': gateway(client =>
    client.workerCall('echo-service-registry', '/services', 'GET')),
  'forge.status': gateway(
    (client, { buildId }) => client.forgeStatus(buildId),
    required('buildId', ID),
  ),
  'forge.list': gateway(client => client.forgeList()),
  'agi.status': gateway(client => client.agiStatus()),
  'agi.history': gateway((client, { limit = 20 }) => client.agiLearningHistory(limit), LIMIT),
  'compose.list': gateway(client => client.composeList()),
  'compose.info': gateway(
    (client, { compoundId }) => client.composeInfo(compoundId),
    required('compoundId', ID),
  ),
  'webhooks.list': gateway(client => client.webhooksList()),
  usage: gateway(client => client.request('/auth/usage')),
  whoami: gateway(client => client.authWhoami()),
}).map(([name, action]) => [`echo.cli.${name}`, action]));

/** Every offered action with its input fields and the schema of its data. */
export function servedActions() {
  return CLI_MANIFEST.actions.flatMap(({ id, command, description }) => {
    const action = ACTIONS.get(id);
    if (!action) return [];
    return [{ id, command, description, input: action.input, data: action.data }];
  });
}

/** The offered actions with their input fields, in the order of the manifest. */
export function listActions() {
  return servedActions().map(({ id, command, description, input }) => ({
    id,
    command,
    description,
    input: input.map(field => ({ name: field.name, required: field.required })),
  }));
}

// ─── Requests ──────────────────────────────────────────────────────────
function isAuthorized(header: string | undefined, token: string): boolean {
  // Node reads header bytes as latin1, so this restores the bytes the caller sent.
  const sent = Buffer.from(header ?? '', 'latin1');
  const expected = Buffer.from(`Bearer ${token}`);
  return sent.length === expected.length && timingSafeEqual(sent, expected);
}

/** The action name in the address, or an empty one when its percent-encoding is broken. */
function decodeName(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return '';
  }
}

/** A caller that never finishes leaves this pending; the time limit then answers the request. */
function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        // The rest is still read and dropped, so the caller can finish sending and see the answer.
        chunks.length = 0;
        reject(new Refusal('body_too_large', `The body is over ${MAX_BODY_BYTES} bytes`));
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function parseInput(fields: readonly Field[], body: Buffer): Input {
  let parsed: unknown = {};
  if (body.length > 0) {
    try {
      parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    } catch {
      throw new Refusal('invalid_input', 'The body is not valid JSON');
    }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Refusal('invalid_input', 'The body must be a JSON object');
  }
  for (const { name, required: isRequired } of fields) {
    if (isRequired && !Object.hasOwn(parsed, name)) {
      throw new Refusal('missing_input', 'A required field is absent', { field: name });
    }
  }
  for (const [name, value] of Object.entries(parsed)) {
    const field = fields.find(candidate => candidate.name === name);
    if (!field) {
      throw new Refusal('invalid_input', 'This field is not known', { field: name });
    }
    if (!field.accepts(value)) {
      throw new Refusal('invalid_input', 'This field has a wrong value', { field: name });
    }
  }
  return parsed as Input;
}

async function answer(req: IncomingMessage, options: ServiceOptions): Promise<object> {
  const path = (req.url ?? '').split('?')[0];
  if (path === '/v1/health' && req.method === 'GET') {
    return { ok: true, data: { version: PACKAGE_VERSION, actions: listActions().length } };
  }
  if (!isAuthorized(req.headers.authorization, options.token)) throw unauthorized();

  if (path === '/v1/health') throw methodNotAllowed();
  if (path === '/v1/actions') {
    if (req.method !== 'GET') throw methodNotAllowed();
    return { ok: true, data: { actions: listActions() } };
  }
  const name = /^\/v1\/actions\/([^/]+)$/.exec(path)?.[1];
  if (name === undefined) throw new Refusal('not_found', 'There is nothing at this path');
  const id = decodeName(name);
  const action = ACTIONS.get(id);
  if (!action) throw new Refusal('unknown_action', 'This action is not offered');
  if (req.method !== 'POST') throw methodNotAllowed();

  // EchoClient ends the process when it is made without a key, so it always gets one here.
  const apiKey = action.needsKey ? getApiKey(options.apiKey) : 'unused';
  if (!apiKey) throw new Refusal('not_configured', 'No API key is configured');

  const input = parseInput(action.input, await readBody(req));
  const data = await action.run(
    input,
    () => new EchoClient(getGatewayUrl(options.gateway), apiKey),
  );
  return { ok: true, action: id, data: data === undefined ? null : data };
}

function toRefusal(err: unknown): Refusal {
  if (err instanceof Refusal) return err;
  const upstreamStatus = err instanceof EchoApiError ? err.status : 0;
  // The gateway can send the code TIMEOUT too; the client's own timeout has the status 408.
  if (err instanceof EchoApiError && err.code === 'TIMEOUT' && upstreamStatus === 408) {
    return timeLimitPassed();
  }
  return new Refusal('upstream_error', 'The action failed', { upstreamStatus });
}

function errorBody({ code, message, detail }: Refusal): object {
  return { ok: false, error: { code, message, ...detail } };
}

async function handle(
  req: IncomingMessage, res: ServerResponse, options: ServiceOptions,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(timeLimitPassed()), options.timeLimit);
  });
  let body: object;
  try {
    body = await Promise.race([answer(req, options), limit]);
  } catch (err) {
    const refusal = toRefusal(err);
    res.statusCode = refusal.status;
    // The rest of an unfinished body must not start the action after all.
    if (refusal.status === 504) res.setHeader('Connection', 'close');
    body = errorBody(refusal);
  } finally {
    clearTimeout(timer);
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

export interface RunningService {
  readonly url: string;
  /**
   * Refuses new connections and calls, and settles when the running calls are answered, at the
   * latest just after the time limit. Every further call gives the same promise.
   */
  readonly stop: () => Promise<void>;
}

/** Start the service. It rejects when the port cannot be used. */
export function startService(options: ServiceOptions): Promise<RunningService> {
  /** Every open connection with its running calls. */
  const connections = new Map<Socket, Set<IncomingMessage>>();
  /** During a stop: connections whose first bytes may have arrived but were not read yet. */
  const unread = new Set<Socket>();
  let stopping: Promise<void> | undefined;

  const listener = (req: IncomingMessage, res: ServerResponse): void => {
    const { socket } = req;
    if (stopping && !unread.has(socket)) {
      // Too late to run. The connection closes after the calls that still run on it.
      req.resume();
      return;
    }
    const calls = connections.get(socket);
    calls?.add(req);
    res.on('finish', () => {
      calls?.delete(req);
      if (!stopping || calls?.size) return;
      const close = () => socket.destroySoon();
      if (req.complete) {
        close();
      } else {
        // A caller that is still sending its body would lose the answer if this closed at once.
        req.once('end', close);
        setTimeout(close, STOP_MARGIN);
      }
    });
    void handle(req, res, options);
  };
  const server = createServer(listener);
  server.on('connection', (socket: Socket) => {
    connections.set(socket, new Set());
    socket.once('close', () => connections.delete(socket));
  });

  const closeIdle = (): void => {
    for (const [socket, calls] of connections) {
      if (calls.size === 0 && !unread.has(socket)) socket.destroySoon();
    }
  };
  const stop = (): Promise<void> => stopping ??= new Promise(resolve => {
    // The close() of an HTTP server would also cut off an answer that is still being written.
    NetServer.prototype.close.call(server, () => resolve());
    for (const socket of connections.keys()) {
      if (socket.bytesRead === 0) unread.add(socket);
    }
    closeIdle();
    // One more turn of the event loop reads what arrived on them before the signal.
    setImmediate(() => setImmediate(() => {
      unread.clear();
      closeIdle();
    }));
    // A caller that does not read its answer must not hold the process.
    setTimeout(resolve, options.timeLimit + STOP_MARGIN);
  });

  // Without this Node answers an unknown Expect header itself, with no token check and no JSON.
  server.on('checkExpectation', listener);
  // A request Node cannot read, such as one with too long an address, showed no valid token.
  server.on('clientError', (_err, socket) => {
    if (!socket.writable) {
      socket.destroy();
      return;
    }
    const body = JSON.stringify(errorBody(unauthorized()));
    socket.end([
      'HTTP/1.1 401 Unauthorized',
      'Content-Type: application/json',
      `Content-Length: ${Buffer.byteLength(body)}`,
      'Connection: close',
      '',
      body,
    ].join('\r\n'), () => socket.destroy());
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(options.port, HOST, () => {
      resolve({ url: `http://${HOST}:${(server.address() as AddressInfo).port}`, stop });
    });
  });
}
