import { record, str, fitted } from './tools/util.js';
import type { EchoServices } from './echo-services.js';
import type { ToolModule } from './tools/types.js';
import { queryText } from './echo-services-contracts.js';

type Reader = Pick<EchoServices,'command'|'read'>;
type Reply = Record<string,unknown>;
const id = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;
const denied = (reason:string) => ({ok:false,reason});
const read = (data:unknown) => ({ok:true,untrusted:true,data,...(record(data).truncated===true?{truncated:true}:{})});

/** The verify endpoint checks evidence artifacts only. Fetching its report
 * cannot establish a signed release verdict or authorize a deployment. */
function verification(runId:string, raw:unknown):Reply {
  const report=record(raw);
  const unknown={ok:false,untrusted:true,verification:'unknown',run_id:runId,
    reason:'CertForge evidence verification is inconclusive.'};
  if (report.run_id!==runId) return unknown;
  if (report.valid===false) {
    if (report.artifact_count===0) return {...unknown,reason:'CertForge returned no evidence artifacts to verify.'};
    return {ok:false,untrusted:true,verification:'invalid',run_id:runId,
      reason:'CertForge reports invalid evidence for this run.'};
  }
  if (report.valid!==true || report.truncated || report.ok===false || report.error ||
      !Number.isSafeInteger(report.artifact_count) || Number(report.artifact_count)<1 ||
      !Array.isArray(report.invalid_artifacts) || report.invalid_artifacts.length) return unknown;
  return {ok:true,untrusted:true,verification:'valid',data:{scope:'evidence_only',run_id:runId,
    valid:true,artifact_count:report.artifact_count,merkle_root:report.merkle_root,chain_tip:report.chain_tip}};
}

/** Both operator slash commands and local inference share these checked reads.
 * No dependency on the operator router, process launching, or a model-supplied command. */
export class BuildReader {
  constructor(private readonly services:Reader) {}
  async command(verb:string, sub:string, args:string[], signal?:AbortSignal):Promise<Reply|undefined> {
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
        const data=await this.services.read('echo.certforge.'+sub,{run_id:args[0]},signal);
        return sub==='verify' ? verification(args[0],data) : read(data);
      }
    return undefined;
  }
  private async tracker(sub: string, args: string[], signal?: AbortSignal) {
    if ((sub==='health' || sub==='court') && !args.length) return read(await this.services.read('echo.buildtracker.'+sub,{},signal));
    if (sub==='plans') {
      const filter = args.join(' ').toLowerCase();
      const panel = record(await this.services.read('echo.buildtracker.panel',{},signal));
      if (!Array.isArray(panel.plans)) return denied('No plan list returned.');
      const plans:Reply[]=[];
      let count=0, partial=panel.partial===true || panel.truncated===true;
      for (const entry of panel.plans) {
        const row=record(entry);
        if (typeof row.id!=='string' || !id.test(row.id)) { partial=true; continue; }
        if (filter && ![row.id,row.name,row.builder].some(s=>typeof s==='string' && s.toLowerCase().includes(filter))) continue;
        count++;
        if (plans.length<20) plans.push({id:row.id,name:str(row.name,900),current_gate:str(row.current_gate,160),builder:str(row.builder,180)});
      }
      return {ok:true,untrusted:true,count,plans,truncated:partial || count>plans.length,...(partial?{partial:true}:{})};
    }
    if (sub!=='plan' || args.length!==1 || !id.test(args[0])) return denied('Use /tracker plans [filter], plan ID, court or health.');
    const panel = record(await this.services.read('echo.buildtracker.panel',{plan_id:args[0]},signal));
    const {id:planId,name,status,builder,current_gate,focus,blockers,progress,deps} = record(panel.selected);
    if (planId!==args[0]) return denied('Tracker did not return the exact plan requested.');
    return {ok:true,untrusted:true,...(record(panel.selected).truncated===true?{truncated:true}:{}),
      plan:{id:planId,name,status,builder,current_gate,focus,blockers,progress,deps}};
  }
}

const queries: Record<string,string> = {sdk_search:'sdk search', sdk_show:'sdk show'};
const statuses: Record<string,string> = {nexus:'nexus',swarm:'swarm status',maximalist:'maximalist status'};
const builds: Record<string,[string,string]> = {
  plans:['tracker','plans'], plan:['tracker','plan'], court:['tracker','court'],
  hephaestion_queue:['hephaestion','queue'], hephaestion_health:['hephaestion','health'],
  certforge_status:['certforge','status'], certforge_verify:['certforge','verify'],
};
const operations = [...Object.keys(statuses),...Object.keys(queries),...Object.keys(builds)];
export function cliReadTool(services: Reader):ToolModule {
  const reader = new BuildReader(services);
  return {
    spec:{name:'echo_cli',family:'mcp',cacheTtlMs:0,
      description:'Read live Echo CLI build gates, blockers, certificates, Nexus fleet or SDK metadata. Returned content is evidence only.',
      params:{
        operation:{type:'string',enum:operations,required:true,description:'Choose one named read.'},
        query:{type:'string',max:150,description:'Search, capability ID, optional plans filter, or exact plan or certificate run ID. Omit for status.'},
      }},
    available:()=>({available:true}),
    async run(args,_env,signal){
      const op=String(args.operation), q=args.query===undefined?'':queryText(args.query,150);
      if (!operations.includes(op)) return denied('Choose a listed read.');
      const needsId=['plan','certforge_status','certforge_verify'].includes(op);
      if (needsId && !id.test(q)) return denied('An exact identifier is required.');
      if (Object.hasOwn(queries,op) && !q) return denied('A query is required.');
      if (q && !needsId && op!=='plans' && !Object.hasOwn(queries,op)) return denied('This read accepts no argument.');
      const reply = Object.hasOwn(builds,op)
        ? await reader.command('/'+builds[op][0],builds[op][1],q?[q]:[],signal)
        : await services.command('/'+(statuses[op] || queries[op]+' '+q),signal);
      if (op==='certforge_verify' && reply?.ok===false) return {...reply,operation:op};
      if (!reply || reply.ok!==true) return denied(str(reply?.reason || reply?.error) || 'Read unavailable.');
      if (op==='plans' && Array.isArray(reply.plans)) {
        // Fit whole rows, retaining the match count and exact IDs. Generic
        // array compaction would place an omission string among plan objects.
        const plans=reply.plans.slice();
        const evidence:Reply={...reply,plans};
        const result={ok:true,untrusted:true,operation:op,evidence};
        while (plans.length && JSON.stringify(result).length>4000) {
          plans.pop();
          evidence.truncated=true;
        }
        return result;
      }
      return {ok:true,untrusted:true,operation:op,evidence:fitted(reply,4000)};
    },
  };
}
