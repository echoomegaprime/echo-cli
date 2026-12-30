import { deadlineSignal } from '../deadline.js';
import { realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, sep } from 'node:path';
import { abortable, throwIfAborted } from './cancellation.js';
import { redact } from './workspace.js';
import { StdioMcp } from '../prime/stdio.js';
import type { Json, McpConnection, Tool } from '../prime/hub.js';

const endpoint = 'https://echo-ghub.grok.me/api/plugin/mcp';
const usage = ['/github status', '/github accounts', '/github repo OWNER/REPO',
  '/github cert OWNER/REPO FULL_SHA VERIFICATION_ID', '/github pr OWNER/REPO NUMBER'];
// Federated MCP registry, pinned to immutable account IDs. A list is routing evidence, not a credential probe.
const registry = new Map([['echoomegaprime', 314902331], ['ECHO-OMEGA-PRIME', 264607697], ['bobmcwilliams4', 235318155]]);
const shaPattern = /^[a-f0-9]{40}$/;
const names = {accounts:'echo_github_accounts', repo:'echo_github_get_repository',
  cert:'echo_github_certificate_status', pr:'echo_github_get_pull_request'} as const;
type Read = keyof typeof names;
type Owner = McpConnection & {close(): void; readonly isClosed?: boolean};
type Target = {owner: string; repo: string};
const record = (v: unknown): Json => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Json : {};
const fail = (action: string, reason: string): Json => ({ok:false, action, reason, untrusted:true});
const mismatch = new Error('GitHub evidence did not match the request');

/** Only an operator-selected, installed OAuth proxy. No shell, token files, PATs, arbitrary URL or command text. */
async function connectProxy(workspace: string): Promise<Owner> {
  const configured = process.env.ECHO_GITHUB_AUTONOMY_MCP_PROXY;
  if (!configured || !isAbsolute(configured)) throw new Error();
  const proxy = realpathSync(configured);
  if (!/(?:^|[/\\])mcp-remote[/\\]dist[/\\]proxy\.js$/.test(proxy) || !statSync(proxy).isFile()) throw new Error();
  // --workspace may select a different tree from the process launch directory.
  for (const root of [process.cwd(), workspace]) {
    const directory = realpathSync(root);
    const rel = relative(directory, proxy);
    if (!statSync(directory).isDirectory() || !(isAbsolute(rel) || rel.startsWith('..' + sep))) throw new Error();
  }
  return StdioMcp.connect({command:process.execPath, cwd:dirname(proxy),
    args:[proxy, endpoint, '--transport', 'http-only', '--silent']}, 30000);
}

function target(input: string): Target | undefined {
  const parts = input.split('/');
  const owner = [...registry.keys()].find(login => login.toLowerCase() === parts[0].toLowerCase());
  if (parts.length !== 2 || !owner || !/^[A-Za-z0-9_.-]{1,100}$/.test(parts[1]) ||
      /^\.+$/.test(parts[1]) || redact(input) !== input) return;
  return {owner,repo:parts[1]};
}

function githubAccountFacts(body: Json) {
  if (!Array.isArray(body.accounts) || body.account_count !== registry.size || body.accounts.length !== registry.size)
    throw mismatch;
  const rows = body.accounts.map(record);
  return [...registry].map(([login, account_id]) => {
    if (!rows.some(row => row.login === login && row.account_id === account_id)) throw mismatch;
    return {login,account_id};
  });
}

function githubRepositoryFacts(body: Json, request: Target) {
  const {owner,repo} = request, identity = record(body.owner), repository = owner + '/' + repo;
  if (identity.login !== owner || identity.id !== registry.get(owner) || body.full_name !== repository ||
      body.name !== repo || typeof body.repository_id !== 'number' || !Number.isSafeInteger(body.repository_id) ||
      body.repository_id < 1 || typeof body.node_id !== 'string' || !body.node_id || body.node_id.length > 160 ||
      typeof body.visibility !== 'string' || !['private','public','internal'].includes(body.visibility) ||
      (body.visibility !== 'internal' && body.private !== (body.visibility === 'private')) ||
      typeof body.archived !== 'boolean') throw mismatch;
  return {repository, repositoryId:body.repository_id, ownerId:identity.id, visibility:body.visibility, archived:body.archived};
}

function githubCertificateFacts(body: Json, repository: Json, sha: string, verificationId: string): Json {
  if (body.schema_version !== 'echo.github.certificate-chat.v2' || body.repository !== repository.full_name ||
      body.repository_id !== repository.repository_id || body.repository_node_id !== repository.node_id ||
      body.release_sha !== sha || body.exact_sha_bound !== true ||
      body.verification_url !== 'https://cert.echo-op.com/v1/public/verifications/' + verificationId) throw mismatch;
  const e2e = record(body.production_e2e), signatures = record(body.signatures);
  const verified = body.ok === true && body.status === 'complete' && body.complete === true &&
    body.certforge_valid === true && e2e.verified === true && e2e.source_sha === sha && e2e.deployment_sha === sha &&
    ['builder','certifier','commander'].every(role => record(signatures[role]).verified === true);
  if (!verified) {
    const pending = ['pending','awaiting_builder','awaiting_commander'].includes(String(body.status));
    return {ok:false, verified:false, sha, reason:pending ? 'Certificate signatures pending' : 'Certificate evidence incomplete'};
  }
  return {verified:true, sha, status:'complete'};
}

function githubPullRequestFacts(body: Json, repository: Json, number: number) {
  const base = record(record(body.base).repo), headSha = record(body.head).sha;
  if (body.number !== number || base.id !== repository.repository_id || base.full_name !== repository.full_name ||
      !(body.state === 'open' || body.state === 'closed') || typeof body.draft !== 'boolean' ||
      typeof headSha !== 'string' || !shaPattern.test(headSha)) throw mismatch;
  return {number, state:body.state, draft:body.draft, headSha};
}

// Check the discovered read-only contract before sending a request. Never substitute a similarly named write.
function contract(tools: Tool[], action: Read): string[] | undefined {
  const matches = tools.filter(tool => tool.name === names[action]);
  if (matches.length !== 1) return;
  const tool = record(matches[0]), schema = record(tool.inputSchema), hints = record(tool.annotations);
  if (hints.readOnlyHint !== true || hints.destructiveHint !== false || schema.type !== 'object') return;
  const properties = record(schema.properties);
  const fields = action === 'accounts' ? [] : ['owner','repo'];
  if (action === 'cert') fields.push('sha','verification_id');
  if (action === 'pr') fields.push('pull_number' in properties ? 'pull_number' : 'number');
  if (!fields.every(key => Object.hasOwn(properties, key)) ||
      (schema.required !== undefined && (!Array.isArray(schema.required) ||
        !schema.required.every(key => fields.includes(key))))) return;
  return fields;
}

function decoded(response: unknown): Json {
  const outer = record(response);
  if (outer.isError || outer.error || outer.ok === false) throw mismatch;
  let value = outer.structuredContent;
  if (value === undefined && Array.isArray(outer.content) && outer.content.length === 1) {
    const item = record(outer.content[0]);
    if (item.type === 'text' && typeof item.text === 'string' && item.text.length <= 131072) value = JSON.parse(item.text);
  }
  const body = record(value);
  if (body.error || body.success === false || body.isError || !Object.keys(body).length) throw mismatch;
  return body;
}

export class GitHubAutonomy {
  private session?: Promise<Owner>;
  private current?: Owner;
  private readonly closed = new AbortController();
  private readonly identities = new Map<string, {id:number; node:unknown}>();

  constructor(private readonly connect?: () => Promise<Owner>, private readonly workspace = process.cwd()) {}

  close(): void {
    if (this.closed.signal.aborted) return;
    this.closed.abort();
    this.current?.close();
    this.current = undefined;
    this.session = undefined;
    this.identities.clear();
  }

  async command(line: string, signal?: AbortSignal): Promise<Json | undefined> {
    const [prefix, operation = 'help', ...words] = line.trim().split(/\s+/);
    if (prefix !== '/github') return;
    if (operation === 'help' && !words.length) return {ok:true, action:'help', readOnly:true, usage};
    const action = operation === 'certificate' ? 'cert' : operation;
    const invalid = () => ({...fail('usage','Use a supported read-only GitHub command'), usage});
    if (!['accounts','repo','pr','cert','status'].includes(action)) return invalid();
    const request = target(words[0] ?? '');
    const sha = words[1]?.toLowerCase(), verificationId = words[2];
    if (action === 'status' || action === 'accounts') {
      if (words.length !== 0) return invalid();
    } else if (!request || (action === 'repo' && words.length !== 1) ||
        (action === 'pr' && (words.length !== 2 || !/^[1-9][0-9]{0,8}$/.test(words[1]))) ||
        (action === 'cert' && (words.length !== 3 || !shaPattern.test(sha) ||
          !/^[A-Za-z0-9_-]{1,160}$/.test(verificationId) || redact(verificationId) !== verificationId))) return invalid();

    const cancel = deadlineSignal(45000, signal ? AbortSignal.any([this.closed.signal, signal]) : this.closed.signal);
    if (cancel.aborted) return fail(action,'GitHub read cancelled');
    if (!this.connect && !process.env.ECHO_GITHUB_AUTONOMY_MCP_PROXY)
      return fail(action,'Configure ECHO_GITHUB_AUTONOMY_MCP_PROXY with the installed mcp-remote/dist/proxy.js path');
    try {
      const owner = await abortable(() => {
        // Preserve the repository identity pin across connections. Never replay a failed request.
        if (this.current?.isClosed) {
          this.current = undefined;
          this.session = undefined;
        }
        this.session ??= (this.connect ? this.connect() : connectProxy(this.workspace)).then(connection => {
          if (this.closed.signal.aborted) { connection.close(); throw mismatch; }
          this.current = connection;
          return connection;
        }).catch(error => { this.session = undefined; throw error; });
        return this.session;
      },cancel);
      const tools = await abortable(() => owner.listTools(cancel),cancel);
      const result = {ok:true, action, untrusted:true, readOnly:true};
      if (action === 'status') {
        const availableReads = (Object.keys(names) as Read[]).filter(kind => contract(tools,kind));
        if (!availableReads.includes('accounts') || !availableReads.includes('repo'))
          return fail(action,'The configured owner lacks verified read-only GitHub contracts');
        return {...result, endpoint, availableReads};
      }
      const read = async (kind: Read, args: Json) => {
        throwIfAborted(cancel);
        const response = await abortable(() => owner.call(names[kind],args,{signal:cancel,timeoutMs:15000}),cancel);
        const body = decoded(response);
        if (body.ok === false && kind !== 'cert') throw mismatch;
        return body;
      };
      const fields = contract(tools,action as Read);
      if (!fields) return fail(action,'The connected owner did not advertise this read-only operation');
      if (action === 'accounts') return {...result, accounts:githubAccountFacts(await read('accounts',{})), evidence:'routing_registry'};
      if (!request || !contract(tools,'repo')) return fail(action,'Repository identity lookup unavailable');
      const repository = await read('repo',request);
      const facts = githubRepositoryFacts(repository,request);
      const previous = this.identities.get(facts.repository);
      if (previous && (previous.id !== facts.repositoryId || previous.node !== repository.node_id)) throw mismatch;
      this.identities.set(facts.repository,{id:facts.repositoryId,node:repository.node_id});
      if (action === 'cert') {
        const value = await read('cert',{...request,sha,verification_id:verificationId});
        return {...result, ...facts, ...githubCertificateFacts(value,repository,sha,verificationId)};
      }
      if (action === 'pr') {
        const number = Number(words[1]);
        const value = await read('pr',{...request,[fields[2]]:number});
        return {...result, ...facts, ...githubPullRequestFacts(value,repository,number)};
      }
      return {...result, ...facts};
    } catch (error) {
      return fail(action, cancel.aborted ? 'GitHub read cancelled or timed out' :
        error === mismatch ? 'GitHub identity or evidence could not be verified' :
        'GitHub Autonomy unavailable or refused the read. Check the configured OAuth connection.');
    }
  }
}
