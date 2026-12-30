import { advise } from './advisers.js';
import { BuildReader } from './cli-reader.js';
import { stripVTControlCharacters } from 'node:util';
import type { Crew, CrewProvider, CrewTask } from './crew.js';
import type { ApproveSwarm, EchoServices } from './echo-services.js';
import type { GitHubAutonomy } from './github-autonomy.js';
import { clip, record, redactDeep, str } from './tools/util.js';
import { redact } from './workspace.js';

type Reply = Record<string, unknown>;
const denied = (reason: string) => ({ok:false, reason});
const id = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const commands = [
  '/work   coordinate build plans     /work status   show Finisher capacity',
  '/auto   /plan   /manual   /bypass   /autopilot   /autopilot off',
  '/claude   /codex   /qcoder   /muse   add a task or type it at the next prompt',
  '/tasks   enter or paste several tasks, then /end or /cancel',
  '/crew probe | list | status ID | output ID | stop ID',
  '/crew start claude:2 codex qcoder -- TASK   (or muse, max 4 active)',
  '/builders [1-4]   /finisher orders | order ID | asks | watch ID',
  '/tracker plans [filter] | plan ID | court | health',
  '/hephaestion health | queue | describe   /certforge health | status ID | verify ID',
  '/nexus   /sdk search TEXT   /sdk show ID   /github help',
  '/ecf TEXT   /memory TEXT   /crystal TEXT   /brain TEXT   /knowledge TEXT',
  '/swarm status | brain   /maximalist status | capabilities | result ID',
  '/adviserswarm QUESTION   /adviseastra QUESTION   /advisefable QUESTION',
  '/details   /exit',
];

export function builderCommand(line: string) {
  const match = /^\/builders(?:\s+([1-4]))?$/.exec(line.trim());
  return match ? '/finisher agents' + (match[1] ? ' '+match[1] : '') : undefined;
}

// No remote text may set terminal control sequences, including when expanded.
function clean(value: string) {
  return stripVTControlCharacters(value).replace(/\p{Cc}|\p{Cf}/gu, c => c === '\n' || c === '\t' ? c : '');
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
  if (typeof value.output === 'string') return (value.source ? tint(36,str(value.source))+'\n' : '')+clip(value.output,16000);
  if (Array.isArray(value.plans)) return value.plans.map(row=> {
    const plan=record(row);
    return [plan.id,plan.name,plan.current_gate].filter(Boolean).join('  ');
  }).join('\n') + '\n'+String(value.count)+(value.partial?' matches in partial list':' matching plans')+(value.truncated && value.plans.length===20 ? '  · showing first 20, narrow the filter' : '');
  const rest = {...value};
  delete rest.ok;
  delete rest.untrusted;
  const summary = JSON.stringify(value.plan ?? value.data ?? rest);
  return tint(36, value.untrusted ? 'Evidence  ' : 'ECHO  ')+clip(summary,500)+'  · /details';
}

export class TerminalDesk {
  constructor(private readonly crew: Pick<Crew,'start'|'list'|'probe'|'output'|'status'|'stop'|'close'> & Partial<Pick<Crew,'advice'|'freeSlots'>>,
    private readonly services: Pick<EchoServices,'command'|'read'|'close'> & Partial<Pick<EchoServices,'askSwarm'>>,
    private readonly github: Pick<GitHubAutonomy,'command'|'close'>) {}

  async close() {
    await Promise.allSettled([this.crew,this.services,this.github].map(async client => client.close()));
  }

  /** Operator commands stay local, including typos. */
  async route(input: string, signal?: AbortSignal, scripted = false, approveSwarm?: ApproveSwarm): Promise<Reply|undefined> {
    const line = input.trim().replace(/^\/[a-zA-Z-]+(?=\s|$)/,v=>v.toLowerCase());
    if (!line.startsWith('/')) return;
    const [verb, sub, ...args] = line.split(/\s+/);
    try {
      if (/^\/advise/i.test(verb)) {
        if (scripted) return denied('Use echo-code chat to ask an adviser.');
        const ask=this.services.askSwarm?.bind(this.services);
        const swarm=ask && approveSwarm ? (question:string, stop?:AbortSignal)=>ask(question,approveSwarm,stop) : undefined;
        return await advise(line,signal,this.crew,swarm) ?? denied('Use /adviserswarm, /adviseastra or /advisefable followed by your question.');
      }
      if (verb === '/desk') return {ok:true,commands};
      if (verb === '/builders') return denied('Use /builders [1-4] interactively.');
      if (verb === '/crew') return await this.manage(line,scripted);
      if (verb === '/github') return await this.github.command(line, signal) ?? denied('Use /github help.');
      const build=await new BuildReader(this.services).command(verb,sub,args,signal);
      if (build) return build;
      return await this.services.command(line,signal) ?? denied('Unknown terminal command. Use /desk for help.');
    } catch(error) {
      return denied(error instanceof Error ? clip(redact(clean(error.message)),500) : 'Terminal command failed.');
    }
  }

  private async manage(line: string, scripted: boolean) {
    const [,action,key,...rest] = line.split(/\s+/);
    if ((!action || action==='list') && !key) return {ok:true,crew:this.crew.list()};
    if (action==='probe' && !key) return {ok:true,crew:this.crew.probe()};
    if (scripted) return denied('Use echo-code chat for agent tasks.');
    if (key && id.test(key) && !rest.length) {
      if (action==='status') return {ok:true,crew:[this.crew.status(key)]};
      if (action==='output') return {ok:true,untrusted:true,output:this.crew.output(key)};
      if (action==='stop') {
        const task=await this.crew.stop(key);
        return task.state==='unknown' ? {ok:false,reason:task.detail,crew:[task]} : {ok:true,crew:[task]};
      }
    }
    const match = /^\/crew\s+start\s+([\w: ]+?)\s+--\s+(.+)$/s.exec(line);
    if (!match) return denied('Use /crew start claude codex:2 muse -- TASK, /crew probe or /crew list.');
    const providers: CrewProvider[] = [];
    for (const token of match[1].split(/\s+/)) {
      const part = /^(claude|codex|qcoder|muse)(?::([1-4]))?$/.exec(token);
      if (!part) return denied('Choose claude, codex, qcoder or muse and an optional count from 1 to 4.');
      for (let i=0; i<Number(part[2] || 1); i++) providers.push(part[1] as CrewProvider);
      if (providers.length>4) return denied('Crew limit is four active tasks.');
    }
    const free=this.crew.freeSlots?.()??(4-this.crew.list().filter(job=>['starting','running','unknown'].includes(job.state)).length);
    if (providers.length>free) return denied('Crew limit is four active tasks.');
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
