import { stripVTControlCharacters } from 'node:util';
import type { Crew, CrewProvider, CrewTask } from './crew.js';
import type { EchoServices } from './echo-services.js';
import type { GitHubAutonomy } from './github-autonomy.js';
import { clip, record, redactDeep, str } from './tools/util.js';
import { redact } from './workspace.js';

type Reply = Record<string, unknown>;
const denied = (reason: string) => ({ok:false, reason});
const read = (data: unknown) => ({ok:true, untrusted:true, data});
const id = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const commands = [
  '/crew probe | list | status ID | output ID | stop ID',
  '/crew start claude:2 codex qcoder -- TASK   (or muse, max 4 active)',
  '/builders [1-4]   /finisher orders | order ID | asks | watch ID',
  '/tracker plans [filter] | plan ID | court | health',
  '/hephaestion health | queue | describe   /certforge health | status ID | verify ID',
  '/nexus   /sdk search TEXT   /sdk show ID   /github help',
  '/ecf TEXT   /memory TEXT   /crystal TEXT   /brain TEXT   /knowledge TEXT',
  '/swarm status | brain   /maximalist status | capabilities | result ID',
  '/details   /exit',
];

export function builderCommand(line: string) {
  const match = /^\/builders(?:\s+([1-4]))?$/.exec(line.trim());
  return match ? '/finisher agents' + (match[1] ? ' '+match[1] : '') : undefined;
}

// No remote text may set terminal control sequences, including when expanded.
function clean(value: string) {
  return stripVTControlCharacters(value).replace(/\p{Cc}|\p{Cf}/gu, c => c === '\n' ? c : '');
}
export function safeResult(value: unknown): unknown {
  if (typeof value === 'string') return redact(clean(value));
  if (Array.isArray(value)) return value.map(safeResult);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key,item]) => [clean(key),safeResult(item)]));
}
export function displayResult(reply: Reply, colors = false, expanded = false) {
  const value = record(redactDeep(safeResult(reply)));
  const tint = (n:number,s:string) => colors ? '\x1b['+n+'m'+s+'\x1b[0m' : s;
  if (expanded) return clip(JSON.stringify(value,null,2),32000);
  if (value.ok === false) return tint(31, 'Error  '+clip(str(value.reason || value.error) || 'Unavailable. Use /details.',400));
  if (Array.isArray(value.commands)) return tint(36,'ECHO  /  Terminal')+'\n'+value.commands.join('\n');
  if (Array.isArray(value.crew)) return value.crew.map(row => {
    const task = record(row), state = str(task.state) || (task.available ? 'installed' : 'missing');
    return str(task.id || task.provider).padEnd(22)+tint(['failed','gated','missing','unknown'].includes(state)?31:36,state.padEnd(12))+' '+clip(str(task.detail),180);
  }).join('\n') || 'No agents. Use /crew probe.';
  if (typeof value.output === 'string') return clip(value.output,16000);
  if (Array.isArray(value.plans)) return value.plans.map(row=> {
    const plan=record(row);
    return [plan.id,plan.name,plan.current_gate].filter(Boolean).join('  ');
  }).join('\n') + '\n'+String(value.count)+' matching plans'+(value.truncated ? '  · showing first 20, narrow the filter' : '');
  const {ok: _ok, untrusted: _untrusted, ...rest} = value;
  const summary = JSON.stringify(value.plan ?? value.data ?? rest);
  return tint(36, value.untrusted ? 'Evidence  ' : 'ECHO  ')+clip(summary,500)+'  · /details';
}

export class TerminalDesk {
  constructor(private readonly crew: Pick<Crew,'start'|'list'|'probe'|'output'|'status'|'stop'|'close'>,
    private readonly services: Pick<EchoServices,'command'|'read'|'close'>,
    private readonly github: Pick<GitHubAutonomy,'command'|'close'>) {}

  async close() {
    await Promise.allSettled([this.crew,this.services,this.github].map(async client => client.close()));
  }

  /** Only operator input enters this router. Unknown conversational shortcuts stay with chat. */
  async route(input: string, signal?: AbortSignal, scripted = false): Promise<Reply|undefined> {
    const line = input.trim();
    if (!line.startsWith('/')) return;
    const [verb, sub, ...args] = line.split(/\s+/);
    try {
      if (verb === '/desk') return {ok:true,commands};
      if (verb === '/builders') return denied('Use /builders [1-4] interactively.');
      if (verb === '/crew') return await this.manage(line,scripted);
      if (verb === '/github') return await this.github.command(line, signal) ?? denied('Use /github help.');
      if (verb === '/tracker') return await this.tracker(sub || 'plans',args,signal);
      if (verb === '/hephaestion') {
        if (args.length || !['health','queue','describe'].includes(sub || 'health')) return denied('Use /hephaestion health, describe or queue.');
        const queue = sub === 'queue';
        return read(await this.services.read('echo.forgeplugin.hephaestion.'+(queue?'list_queue':sub || 'health'),
          queue?{limit:10,offset:0}:{},signal));
      }
      if (verb === '/certforge') {
        if ((!sub || sub==='health') && !args.length) return read(await this.services.read('echo.certforge.health',{},signal));
        if (!['status','verify'].includes(sub) || args.length!==1 || !id.test(args[0])) return denied('Use /certforge health, status ID or verify ID.');
        return read(await this.services.read('echo.certforge.'+sub,{run_id:args[0]},signal));
      }
      return await this.services.command(line,signal);
    } catch(error) {
      return denied(error instanceof Error ? clip(redact(clean(error.message)),500) : 'Terminal command failed.');
    }
  }

  private async tracker(sub: string, args: string[], signal?: AbortSignal) {
    if ((sub==='health' || sub==='court') && !args.length) return read(await this.services.read('echo.buildtracker.'+sub,{},signal));
    if (sub==='plans') {
      const filter = args.join(' ').toLowerCase();
      const panel = record(await this.services.read('echo.buildtracker.panel',{},signal));
      if (!Array.isArray(panel.plans)) return denied('No plan list returned.');
      const rows = panel.plans.map(record).filter(p=>[p.id,p.name,p.builder].some(s=>str(s).toLowerCase().includes(filter)));
      return {ok:true,untrusted:true,count:rows.length,plans:rows.slice(0,20).map(({id,name,current_gate,builder})=>({id,name,current_gate,builder})),
        truncated:rows.length>20};
    }
    if (sub!=='plan' || args.length!==1 || !id.test(args[0])) return denied('Use /tracker plans [filter], plan ID, court or health.');
    const panel = record(await this.services.read('echo.buildtracker.panel',{plan_id:args[0]},signal));
    const {id:planId,name,status,builder,current_gate,focus,blockers,progress,deps} = record(panel.selected);
    if (planId!==args[0]) return denied('Tracker did not return the exact plan requested.');
    return {ok:true,untrusted:true,plan:{id:planId,name,status,builder,current_gate,focus,blockers,progress,deps}};
  }

  private async manage(line: string, scripted: boolean) {
    const [,action,key,...rest] = line.split(/\s+/);
    if ((!action || action==='list') && !key) return {ok:true,crew:this.crew.list()};
    if (action==='probe' && !key) return {ok:true,crew:this.crew.probe()};
    if (scripted) return denied('Use echo-code chat for agent tasks.');
    if (key && id.test(key) && !rest.length) {
      if (action==='status') return {ok:true,crew:[this.crew.status(key)]};
      if (action==='output') return {ok:true,untrusted:true,output:this.crew.output(key)};
      if (action==='stop') return {ok:true,crew:[await this.crew.stop(key)]};
    }
    const match = /^\/crew\s+start\s+([\w: ]+?)\s+--\s+(.+)$/.exec(line);
    if (!match) return denied('Use /crew start claude codex:2 muse -- TASK, /crew probe or /crew list.');
    const providers: CrewProvider[] = [];
    for (const token of match[1].split(/\s+/)) {
      const part = /^(claude|codex|qcoder|muse)(?::([1-4]))?$/.exec(token);
      if (!part) return denied('Choose claude, codex, qcoder or muse and an optional count from 1 to 4.');
      for (let i=0; i<Number(part[2] || 1); i++) providers.push(part[1] as CrewProvider);
      if (providers.length>4) return denied('Crew limit is four active tasks.');
    }
    const active = this.crew.list().filter(job=>['starting','running'].includes(job.state));
    if (providers.length+active.length>4) return denied('Crew limit is four active tasks.');
    const available = this.crew.probe().filter(p=>p.available).map(p=>p.provider);
    const missing = providers.find(p=>!available.includes(p));
    if (missing) return denied(missing+' unavailable. Use /crew probe.');
    const started: CrewTask[] = [];
    try {
      for (const provider of providers) started.push(this.crew.start(provider,match[2]));
      return {ok:true,crew:started};
    } catch(error) {
      if (!started.length) throw error;
      await Promise.allSettled(started.map(job=>this.crew.stop(job.id)));
      return denied('Group start interrupted. Stop requested for '+started.map(job=>job.id).join(', ')+'. Check /crew before retrying.');
    }
  }
}
