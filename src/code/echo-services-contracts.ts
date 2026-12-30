import { stripVTControlCharacters } from 'node:util';
import { redact } from './workspace.js';
import { record, redactedStr, fitted } from './tools/util.js';

type Fields = Record<string, unknown>;
type Arg = 'query' | 'limit' | 'offset' | 'plan_id' | 'run_id' | 'include_archived';
interface Contract { scope: string; args?: Arg[]; bare?: boolean }

/** Registration and tier alone never grant access. Some nominally tier-zero
 * capabilities write feedback. Only the following reviewed reads may run. */
const contracts: Record<string, Contract> = {
  'echo.context.recall': { scope: 'context.read', args: ['query','limit'] },
  'echo.continuity.recall': { scope: 'continuity.read', args: ['query'] },
  'echo.knowledge.search': { scope: 'knowledge.read', args: ['query','limit'] },
  'echo.crystal.search': { scope: 'crystal.read', args: ['query','limit'] },
  'echo.brain.search': { scope: 'brain.read', args: ['query','limit'] },
  'echo.nexus': { scope: 'monitor.read' },
  'echo.swarm.brain_health': { scope: 'swarm.read' },
  'echo.swarm.health': { scope: 'swarm.read' },
  // These HTTP handlers reject the flat command field accepted by the routers.
  'echo.fusion.maximalist.health': { scope: 'tier:0', bare: true },
  'echo.fusion.maximalist.capabilities': { scope: 'tier:0', bare: true },
  'echo.fusion.maximalist.result': { scope: 'tier:0', bare: true, args:['run_id'] },
  'echo.forgeplugin.hephaestion.health': { scope: 'forge_plugins.read' },
  'echo.forgeplugin.hephaestion.describe': { scope: 'forge_plugins.read' },
  'echo.forgeplugin.hephaestion.list_queue': { scope: 'forge_plugins.read', args:['limit','offset'] },
  'echo.buildtracker.health': { scope: 'tier:0' },
  'echo.buildtracker.history': { scope: 'tier:0', args:['limit'] },
  'echo.buildtracker.court': { scope: 'tier:0' },
  'echo.buildtracker.panel': { scope: 'tier:0', args:['plan_id'] },
  'echo.buildtracker.portfolio': { scope: 'tier:0', args:['include_archived'] },
  'echo.certforge.health': { scope: 'certforge.read' },
  'echo.certforge.status': { scope: 'certforge.read', args:['run_id'] },
  'echo.certforge.verify': { scope: 'certforge.read', args:['run_id'] },
};

export class ServiceError extends Error {}
export const validId = (id: unknown): id is string => typeof id === 'string' && /^echo\.[A-Za-z0-9_.-]{1,180}$/.test(id);
const textId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;
export function queryText(value: unknown, max = 500): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || redact(value) !== value || /[\p{Cc}\p{Cf}]/u.test(value))
    throw new ServiceError('Enter a short query without credentials or control characters.');
  return value.trim();
}
export function requestFor(id: string, fields: Fields) {
  const contract = validId(id) && contracts[id];
  if (!contract) throw new ServiceError('This capability is not an admitted terminal read.');
  const keys = contract.args ?? [];
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).some(k => !keys.includes(k as Arg)))
    throw new ServiceError('Unexpected read parameters.');
  const params: Fields = contract.bare ? {} : {command:id.split('.').at(-1)};
  for (const key of keys) {
    const value = fields[key];
    if (key === 'query') { params.query = queryText(value); continue; }
    if (key === 'limit' && value === undefined) { params.limit = 5; continue; }
    if (value === undefined && key !== 'run_id') continue;
    if (key === 'offset' || key === 'limit') {
      const max = key === 'offset' ? 10000 : keys.includes('query') ? 10 : 25;
      if (typeof value === 'number' && Number.isInteger(value) && value >= (key === 'offset' ? 0 : 1) && value <= max) {
        params[key] = value; continue;
      }
    } else if (key === 'include_archived' ? typeof value === 'boolean' : typeof value === 'string' && textId.test(value)) {
      params[key] = value; continue;
    }
    throw new ServiceError('Invalid or missing ' + key + '.');
  }
  return {scope:contract.scope,params};
}

export const clean = (value:unknown, limit = 300) =>
  stripVTControlCharacters(redactedStr(value, limit)).replace(/[\p{Cc}\p{Cf}]/gu, ' ');

export function detail(id: string, raw: unknown) {
  const data=record(raw), cap=record(data.capability);
  if (cap.id !== id) throw new ServiceError('SDK could not verify this exact capability.');
  const registered = data.registration_state === 'registered' && record(data.registration_check).verified !== false;
  const health = clean(data.health_status,32);
  const scope = clean(cap.required_scope,100);
  const tier = Number.isInteger(cap.tier) ? Number(cap.tier) : null;
  const allowed = contracts[id];
  const readable = !!allowed && registered && data.health_status === 'green' && tier === 0 &&
    cap.required_scope === allowed.scope && cap.verb === id.split('.').at(-1) &&
    [cap.danger_tier,record(cap.metadata).danger_tier].every(v => v === undefined || v === 0);
  const params = (Array.isArray(cap.params) ? cap.params.slice(0,24) : []).map(raw => {
    const p=record(raw);
    return {name:clean(p.name,64),type:clean(p.type,40),required:p.required === true};
  });
  return {id,registered,health,scope,tier,description:clean(cap.description),params,readable};
}

const unsafe = /(?:^__proto__$|^prototype$|^constructor$|password|secret|cookie|authorization|credential|private_key|api[_-]?key|token|raw_prompt|sdk_gate|^env$)/i;
interface Projection { truncated: boolean }
function project(value: unknown, bounds: Projection, depth = 0): unknown {
  if (typeof value === 'string') return clean(value,1200);
  if (typeof value === 'boolean' || typeof value === 'number' || value === null) return value;
  if (depth >= 8) { bounds.truncated=true; return null; }
  if (Array.isArray(value)) {
    if (value.length>200) bounds.truncated=true;
    return value.slice(0,200).map(v=>project(v,bounds,depth+1));
  }
  const entries=Object.entries(record(value)).filter(([k]) => /^[\w.:-]{1,120}$/.test(k) && !unsafe.test(k));
  if (entries.length>80) bounds.truncated=true;
  return Object.fromEntries(entries.slice(0,80).map(([k,v])=>[k,project(v,bounds,depth+1)]));
}
function pick(row: unknown, keys: string[]) {
  const obj = record(row);
  return Object.fromEntries(keys.filter(k => Object.hasOwn(obj,k)).map(k => [k,obj[k]]));
}
function projection(value: unknown, budget: number, bounds: Projection) {
  const projected=project(value,bounds);
  const data=fitted(projected,budget);
  if (!bounds.truncated && data===projected) return data;
  // Keep omissions out of row counts. The marker is ours, even if the source says otherwise.
  return Array.isArray(data) ? {truncated:true,items:data} : {...record(data),truncated:true};
}
function rows(bounds: Projection, value: unknown, keys: string[], count = 5) {
  if (!Array.isArray(value)) throw new ServiceError('SDK returned no verified result list.');
  if (value.length>count) bounds.truncated=true;
  return value.slice(0,count).map(row=>pick(row,keys));
}

/** Expose excerpts, identities and status only. Never send full SDK envelopes,
 * memory records, connection addresses or bridge diagnostics to a model. */
export function responseFor(id: string, raw: unknown, params:Fields): unknown {
  const body=record(raw);
  const limit = Number(params.limit ?? 5);
  let result:unknown;
  const bounds={truncated:body.truncated===true || body.partial===true || body.has_more===true};
  if (id === 'echo.continuity.recall') {
    if (body.ok !== true || body.service !== 'echo-continuity-fabric-mcp') throw new ServiceError('ECF did not confirm its identity.');
    const data = record(body.result), groups: Fields={};
    for (const key of ['projects','events','knowledge','attention','artifacts','skills']) {
      if (data[key] !== undefined) groups[key] = rows(bounds,data[key],['id','title','name','kind','status','content_text','body','detail','current_objective','occurred_at','verification_state'],3);
    }
    result=groups;
  } else if (typeof params.query === 'string') {
    const entries=body.hits ?? body.data ?? body.results ?? body.memories ?? body.crystals;
    result={hits:rows(bounds,entries,['id','doc_id','document_id','crystal_id','episode_id','title','summary','snippet','content','kind','text','created_at','score'],limit)};
  } else if (id === 'echo.nexus') {
    if (body.ok !== true) throw new ServiceError('Echo Nexus did not confirm a fleet response.');
    if (Array.isArray(body.nodes) && typeof body.count==='number' && body.count>body.nodes.length) bounds.truncated=true;
    result = {...pick(body,['count','up','down_reachable','generated_at']), nodes:rows(bounds,body.nodes,['name','id','ok','status','reachable','role','is_reachable_from_forge'],40)};
  } else if (id === 'echo.swarm.brain_health') {
    if (body.ok!==true || body.phase!=='swarm-brain-v2' || !Number.isSafeInteger(body.live_lanes) || Number(body.live_lanes)<0)
      throw new ServiceError('Swarm Brain did not confirm its identity and availability.');
    result={...pick(body,['ok','phase','live_lanes','offpool_lanes','proven_health_lanes','probation_lanes','max_inflight_lane_calls','ts']),
      counts:pick(body.counts,['runs_total','runs_1h','short_circuits','lanes_learned','trust_rows'])};
  } else if (id === 'echo.swarm.health') {
    if (body.ok !== true) throw new ServiceError('Swarm did not confirm health.');
    result=pick(body,['ok','status','healthy','stale','pools','workers','count','total','version']);
  } else if (id.startsWith('echo.fusion.maximalist.')) {
    if (body.profile !== 'MAXIMALIST_RECONSTRUCTED' || body.historical_parity !== false || body.credential_values_exposed === true ||
        (id.endsWith('.health') && (body.ok !== true || body.service !== 'echo-fusion-worker')) ||
        (id.endsWith('.result') && body.run_id !== params.run_id))
      throw new ServiceError('Maximalist response identity was not verified.');
    result=pick(body,['service','version','core_version','profile','historical_parity','active_runs','configured_seat_count',
      'ready','planner_ready','ready_swarm_seats','ready_trinity_seats','capability_ready','selected_capability_count',
      'ready_capability_count','degraded_capability_ids','run_id','phase','done','status','result']);
  } else if (id === 'echo.buildtracker.history') {
    result=rows(bounds,raw,['actor','msg','ts'],limit);
  } else if (id === 'echo.buildtracker.panel') {
    const selected=record(body.selected);
    if (!Array.isArray(body.plans) || (params.plan_id && (selected.id !== params.plan_id || redact(String(selected.id)) !== selected.id)))
      throw new ServiceError('Build Tracker did not return the requested plan.');
    // Keep only searchable headers until the local filter has seen every SDK row.
    // Generic projection and compaction would silently discard late matches.
    const plans:Fields[]=[];
    for (const rawPlan of body.plans) {
      const row=record(rawPlan);
      if (typeof row.id !== 'string' || !textId.test(row.id) || redact(row.id)!==row.id) continue;
      const header:Fields={id:row.id};
      for (const key of ['name','builder','current_gate']) {
        const value=row[key];
        if (typeof value==='string' || typeof value==='number')
          header[key]=clean(value,typeof value==='string' ? value.length : 1200);
      }
      plans.push(header);
    }
    const partial=plans.length!==body.plans.length || body.truncated===true || body.partial===true ||
      body.has_more===true || [body.total,body.total_plans,body.count].some(n=>typeof n==='number' && n>plans.length);
    const panel:Fields={plans,partial};
    if (params.plan_id) {
      const fields=pick(selected,['name','done','status','builder','current_gate','focus','blockers','progress','deps']);
      // Provide only public, unfinished objectives of the exact current gate. No raw control records.
      const gates=Array.isArray(selected.gates)?selected.gates.filter(row=>record(row).id===selected.current_gate):[];
      if(gates.length===1) {
        const objectives=record(gates[0]).objectives;
        if(Array.isArray(objectives)){
          const open=objectives.map(record).filter(o=>o.done===false && typeof o.text==='string');
          panel.open=open.slice(0,4).map(o=>clean(o.text as string,600));
          panel.remaining=open.length;
        }
      }
      panel.selected={id:selected.id,...record(projection(fields,64000,{truncated:selected.truncated===true}))};
    }
    return panel;
  } else {
    if (params.run_id && body.run_id !== params.run_id) throw new ServiceError('Certification run identity mismatch.');
    result=body;
  }
  const projected=projection(result,id.startsWith('echo.buildtracker.')?64000:8000,bounds);
  if (!Array.isArray(projected) && !Object.keys(record(projected)).length) throw new ServiceError('SDK returned an unrecognized result.');
  return projected;
}
