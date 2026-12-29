import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitHubAutonomy } from '../src/code/github-autonomy.js';
import { StdioMcp } from '../src/prime/stdio.js';

const repo = 'echoomegaprime/echo-cli', sha = 'abcde12345'.repeat(4);
const args = {owner: 'echoomegaprime', repo: 'echo-cli'};
const accounts = [
  {login: 'echoomegaprime', account_id: 314902331},
  {login: 'ECHO-OMEGA-PRIME', account_id: 264607697},
  {login: 'bobmcwilliams4', account_id: 235318155},
];
const metadata = {repository_id: 14, node_id: 'R_abc', owner: {login: args.owner, id: 314902331},
  name: args.repo, full_name: repo, private: false, visibility: 'public', archived: false, default_branch: 'main'};
const cert = {ok: true, schema_version: 'echo.github.certificate-chat.v2', repository: repo, repository_id: 14,
  repository_node_id: metadata.node_id, release_sha: sha, exact_sha_bound: true, certforge_valid: true,
  verification_url: 'https://cert.echo-op.com/v1/public/verifications/verify_fixture',
  production_e2e: {verified: true, source_sha: sha, deployment_sha: sha}, complete: true, status: 'complete',
  signatures: {builder: {verified: true}, certifier: {verified: true}, commander: {verified: true}}};
const query = ['/github cert', repo, sha, 'verify_fixture'].join(' ');
function tool(name: string, required: string[], read = true) {
  return {name: 'echo_github_' + name, annotations: {readOnlyHint: read, destructiveHint: !read},
    inputSchema: {type: 'object', required, properties: Object.fromEntries(required.map(k => [k, {type: k === 'pull_number' ? 'integer' : 'string'}]))}};
}
function setup() {
  const tools = [tool('accounts', []), tool('get_repository', ['owner','repo']),
    tool('certificate_status', ['owner','repo','sha']), tool('create_pull_request', [], false)];
  Object.assign(tools[2].inputSchema.properties, {verification_id: {type: 'string'}});
  const data: Record<string, unknown> = {accounts: {account_count: 3, accounts}, get_repository: metadata,
    certificate_status: cert, get_pull_request: {number: 7, state: 'open', draft: true, head: {sha},
      base: {repo: {id: 14, full_name: repo}}, body: 'DO-NOT-DISPLAY'}};
  const connection = {listTools: vi.fn(async () => tools),
    call: vi.fn(async (name: string) => ({structuredContent: data[name.slice('echo_github_'.length)]})),
    close: vi.fn()};
  const connect = vi.fn(async () => connection);
  return {owner: new GitHubAutonomy(connect), connection, connect, data, tools};
}
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('Echo GitHub Autonomy read-only terminal', () => {
  it('does not connect for unrelated text, usage, invalid input, or writes', async () => {
    const {owner, connect} = setup();
    expect(await owner.command('/github-other')).toBeUndefined();
    expect((await owner.command('/github'))?.ok).toBe(true);
    for (const line of ['/github merge 42', '/github repo unknown/sample', '/github repo echoomegaprime/..',
      '/github repo ' + repo + '?x', '/github pr ' + repo + ' 0', '/github pr ' + repo + ' 2 extra',
      '/github cert ' + repo + ' abc verify_fixture', query + '/bad', query + ' more']) {
      expect((await owner.command(line))?.ok).toBe(false);
    }
    expect(connect).not.toHaveBeenCalled();
  });

  it('never starts an implicit OAuth client or uses an unreviewed executable', async () => {
    const connect = vi.spyOn(StdioMcp, 'connect').mockRejectedValue(new Error('DO-NOT-DISPLAY'));
    for (const path of ['', './proxy.js', '/tmp/unrelated.js']) {
      vi.stubEnv('ECHO_GITHUB_AUTONOMY_MCP_PROXY', path);
      const result = await new GitHubAutonomy().command('/github accounts');
      expect(result?.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain('DO-NOT-DISPLAY');
    }
    expect(connect).not.toHaveBeenCalled();
  });

  it('keeps the resolved proxy outside both the selected workspace and the launch directory', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'github-proxy-'));
    const proxy = (root: string) => join(root, 'mcp-remote', 'dist', 'proxy.js');
    const workspace = join(dir, 'project'), cwd = join(dir, 'launch'), installed = join(dir, 'project-tools');
    const alias = join(dir, 'workspace-link');
    const connect = vi.spyOn(StdioMcp, 'connect').mockRejectedValue(new Error('offline'));
    const launch = vi.spyOn(process, 'cwd').mockReturnValue(cwd);
    try {
      for (const root of [workspace, cwd, installed]) {
        mkdirSync(dirname(proxy(root)), { recursive:true });
        writeFileSync(proxy(root), '');
      }
      symlinkSync(workspace, alias, 'junction');
      const attempt = async (root: string, configured: string) => {
        vi.stubEnv('ECHO_GITHUB_AUTONOMY_MCP_PROXY', configured);
        const owner = new GitHubAutonomy(undefined, root);
        try { await owner.command('/github status'); } finally { owner.close(); }
      };
      await attempt(workspace, proxy(workspace));
      await attempt(workspace, proxy(cwd));
      await attempt(alias, proxy(workspace));
      await attempt(workspace, proxy(alias));
      await attempt(join(dir, 'missing'), proxy(installed));
      expect(connect).not.toHaveBeenCalled();
      await attempt(workspace, proxy(installed));
      expect(connect).toHaveBeenCalledOnce();
      expect(connect.mock.calls[0][0].args[0]).toBe(realpathSync(proxy(installed)));
    } finally {
      launch.mockRestore();
      rmSync(dir, {recursive:true, force:true});
    }
  });

  it('uses one on-demand session, verifies every routed account and closes once', async () => {
    const {owner, connection, connect} = setup();
    expect(await owner.command('/github accounts')).toMatchObject({ok: true, untrusted: true, accounts});
    expect(await owner.command('/github status')).toMatchObject({ok: true, action:'status'});
    expect(connect).toHaveBeenCalledOnce();
    expect(connection.call).toHaveBeenCalledTimes(1);
    owner.close(); owner.close();
    expect(connection.close).toHaveBeenCalledOnce();
    expect((await owner.command('/github accounts'))?.ok).toBe(false);
  });

  it('reconnects after a dropped proxy without replaying the failed request or losing the identity pin', async () => {
    const first=setup(), next=setup();
    const dropped={...first.connection,isClosed:false};
    const connect=vi.fn().mockResolvedValueOnce(dropped).mockResolvedValue(next.connection);
    const owner=new GitHubAutonomy(connect);
    const line='/github repo '+repo;
    expect(await owner.command(line)).toMatchObject({ok:true});
    dropped.call.mockImplementationOnce(async()=>{ dropped.isClosed=true; throw new Error('dropped'); });
    expect(await owner.command(line)).toMatchObject({ok:false});
    expect(connect).toHaveBeenCalledOnce();
    expect(dropped.call).toHaveBeenCalledTimes(2);
    next.data.get_repository={...metadata,repository_id:15};
    expect(await owner.command(line)).toMatchObject({ok:false,reason:expect.stringContaining('identity')});
    next.data.get_repository=metadata;
    expect(await owner.command(line)).toMatchObject({ok:true,repositoryId:14});
    expect(connect).toHaveBeenCalledTimes(2);
    owner.close();
    expect(next.connection.close).toHaveBeenCalledOnce();
    expect((await owner.command(line))?.ok).toBe(false);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('rejects incomplete, duplicate or mismatched account evidence', async () => {
    const {data, owner} = setup();
    for (const rows of [accounts.slice(1), [accounts[1],accounts[1],accounts[2]],
      [{...accounts[0],account_id: 6},...accounts.slice(1)]]) {
      data.accounts = {account_count: rows.length, accounts: rows};
      expect((await owner.command('/github accounts'))?.ok).toBe(false);
    }
  });

  it('projects only repository facts, rejects owner mismatch and numeric identity changes', async () => {
    const {owner, data, connection} = setup();
    data.get_repository = {...metadata, description:'DO-NOT-DISPLAY', html_url:'DO-NOT-DISPLAY'};
    const result = await owner.command('/github repo ECHOOMEGAPRIME/echo-cli');
    expect(result).toMatchObject({ok:true, repository:repo, repositoryId:14, visibility:'public'});
    expect(JSON.stringify(result)).not.toContain('DO-NOT-DISPLAY');
    expect(connection.call).toHaveBeenCalledWith('echo_github_get_repository',args,expect.anything());
    for (const change of [{owner:{login:args.owner,id:2}}, {full_name:'echoomegaprime/other'}, {repository_id:15}]) {
      data.get_repository = {...metadata,...change};
      expect((await owner.command('/github repo ' + repo))?.ok).toBe(false);
    }
  });

  it('binds a certificate to the requested verification, exact release, deployment and repository', async () => {
    const {owner,data,connection} = setup();
    expect(await owner.command(query)).toMatchObject({ok:true, verified:true, sha});
    expect(connection.call).toHaveBeenCalledWith('echo_github_certificate_status',
      {...args, sha, verification_id:'verify_fixture'},expect.anything());
    for (const change of [{repository_id:15}, {repository_node_id:'other'}, {release_sha:'e'.repeat(40)},
      {verification_url:cert.verification_url+'x'}, {signatures:{}}, {certforge_valid:false},
      {production_e2e:{...cert.production_e2e,deployment_sha:'c'.repeat(40)}}]) {
      data.certificate_status = {...cert,...change};
      expect((await owner.command(query))?.ok).toBe(false);
    }
    data.certificate_status = {...cert, ok:false, complete:false, status:'pending', message:'DO-NOT-DISPLAY'};
    const pending = await owner.command(query);
    expect(pending).toMatchObject({ok:false,verified:false});
    expect(JSON.stringify(pending)).not.toContain('DO-NOT-DISPLAY');
  });

  it('never substitutes PR creation for a missing read, and requires affirmative annotations', async () => {
    const {owner,tools,connection} = setup();
    const request = '/github pr ' + repo + ' 7';
    expect((await owner.command(request))?.ok).toBe(false);
    tools.push(tool('get_pull_request',['owner','repo','pull_number'],false));
    expect((await owner.command(request))?.ok).toBe(false);
    expect(connection.call).not.toHaveBeenCalled();
  });

  it('shows a discovered PR only for the requested base repository and number', async () => {
    const {owner,tools,data} = setup();
    tools.push(tool('get_pull_request',['owner','repo','pull_number']));
    const request = '/github pr ' + repo + ' 7';
    const result = await owner.command(request);
    expect(result).toMatchObject({ok:true, number:7, state:'open', headSha:sha});
    expect(JSON.stringify(result)).not.toContain('DO-NOT-DISPLAY');
    data.get_pull_request = {...data.get_pull_request as object, number: 8};
    expect((await owner.command(request))?.ok).toBe(false);
  });

  it('rejects ambiguous tools, malformed content and owner refusals without leaking details', async () => {
    const {owner,connection,tools} = setup();
    connection.call.mockRejectedValueOnce(new Error('DO-NOT-DISPLAY'));
    const failure = await owner.command('/github accounts');
    expect(failure?.ok).toBe(false);
    expect(JSON.stringify(failure)).not.toContain('DO-NOT-DISPLAY');
    connection.call.mockResolvedValueOnce({structuredContent: 'not an object'});
    expect((await owner.command('/github accounts'))?.ok).toBe(false);
    const another = setup();
    another.tools.push(tools[0]);
    expect((await another.owner.command('/github accounts'))?.ok).toBe(false);
    expect(another.connection.call).not.toHaveBeenCalled();
  });

  it('aborts between reads even if the transport ignores the signal', async () => {
    const {owner,connection} = setup();
    const abort = new AbortController();
    connection.call.mockImplementationOnce(async () => {abort.abort(); return {structuredContent:metadata};});
    expect((await owner.command(query, abort.signal))?.ok).toBe(false);
    expect(connection.call).toHaveBeenCalledTimes(1);
  });

  it('preserves the real stdio initialization and JSON text result path with a fixed local stand-in', async () => {
    const script = [
      "const rl = require('node:readline').createInterface({input:process.stdin});",
      "rl.on('line', line => { const msg=JSON.parse(line); if (!msg.id) return;",
      "const results = " + JSON.stringify({
        initialize:{protocolVersion:'2024-11-05',capabilities:{tools:{}}},
        'tools/list':{tools:[tool('accounts',[])]},
        'tools/call':{content:[{type:'text',text:JSON.stringify({account_count:3,accounts})}]},
      }) + ";",
      "if (msg.method === 'tools/call' && msg.params.name !== 'echo_github_accounts') process.exit(2);",
      "console.log(JSON.stringify({id:msg.id,jsonrpc:'2.0',result:results[msg.method]})); });",
    ].join('\n');
    const adapter = new GitHubAutonomy(() => StdioMcp.connect({command:process.execPath,args:['-e',script]},2000));
    try {
      expect(await adapter.command('/github accounts')).toMatchObject({ok:true, accounts});
    } finally { adapter.close(); }
  });

  it('refuses unavailable discovery and conflicting visibility instead of implying healthy access', async () => {
    const {owner, connection, data} = setup();
    connection.listTools.mockResolvedValueOnce([]);
    expect((await owner.command('/github status'))?.ok).toBe(false);
    data.get_repository = {...metadata, private:true};
    expect((await owner.command('/github repo ' + repo))?.ok).toBe(false);
  });

  it('closes a late session after cancellation without calling a tool', async () => {
    const {connection} = setup();
    let resolve!: (owner: typeof connection) => void;
    const adapter = new GitHubAutonomy(() => new Promise<typeof connection>(done => { resolve = done; }));
    const pending = adapter.command('/github accounts');
    adapter.close();
    resolve(connection);
    expect((await pending)?.ok).toBe(false);
    expect(connection.call).not.toHaveBeenCalled();
    expect(connection.close).toHaveBeenCalledOnce();
  });
});
