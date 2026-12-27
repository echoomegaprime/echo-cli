import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {object,unwrap,type SdkBroker} from './hub.js';
import {WorkspaceHttpError} from './workspace.js';
import {deadlineSignal} from '../deadline.js';

const allowed=/^[a-z0-9][a-z0-9_-]{0,48}$/;
/** At most 160 characters, with at most one `:tag` at the end (`qwen3:8b`, `vendor/model:free`). */
const modelId=/^(?=.{1,160}$)[@a-zA-Z0-9][a-zA-Z0-9@._/-]*(?::[a-zA-Z0-9_][a-zA-Z0-9._-]*)?$/;
export function inventory(roster:unknown,health:unknown,now=Date.now(),enabled=false){
 const r=object(roster),h=object(health);
 const models:{id:string;label:string;model:string;provider:string;available:boolean;reason:string}[]=[];
 const add=(provider:unknown,model:unknown,session:boolean,eligible=false)=>{
  if(typeof provider!=='string'||!allowed.test(provider)||typeof model!=='string'||!modelId.test(model)||model.includes('..'))return;
  const id=provider+'::'+model;
  if(models.some(m=>m.id===id))return;
  const available=enabled&&eligible&&!session&&h.ready===true;
  models.push({id,provider,model,label:session?'Swarm session':'Swarm fleet',available,
   reason:available?'Single message · may be metered':session?'Use the signed-in provider in Chat when available.':'Swarm only — direct access not confirmed'});
 };
 const time=Date.parse(String(r.generated_at_iso));
 if(r.schema==='echo.maximalist.fleet-roster.v1'&&time<=now&&now-time<36*3600000&&Array.isArray(r.lanes)){
  for(const lane of r.lanes.slice(0,128)){
   const row=object(lane);
   if(row.ref===String(row.provider)+'::'+String(row.model)&&row.quarantined!==true)
    add(row.provider,row.model,false,row.enabled!==false&&row.available!==false&&row.disabled!==true&&row.trinity_only!==true&&row.provider!=='anthropic'&&!String(row.provider).endsWith('_session'));
  }
 }
 const sessions=object(object(h.session_seats).models);
 for(const id of ['codex','grok']){
  const names=sessions[id];
  if(Array.isArray(names))for(const name of names.slice(0,20))add(id+'_session',name,true);
 }
 return {models};
}
export async function swarmModels(signal:AbortSignal,enabled=false){
 const [roster,health]=await Promise.all([
  readFile('/var/lib/echo/maximalist-fleet/roster.json','utf8').then(s=>s.length<=1048576?JSON.parse(s):{}).catch(()=>({})),
  fetch('http://127.0.0.1:8358/health',{redirect:'error',signal:deadlineSignal(3000,signal)})
   .then(async r=>r.ok&&r.headers.get('content-type')?.includes('application/json')?await r.json():{}).catch(()=>({}))
 ]);
 return inventory(roster,health,Date.now(),enabled);
}
export async function askFleet(input:unknown,rows:ReturnType<typeof inventory>['models'],sdk:SdkBroker){
 const data=object(input),row=rows.find(m=>m.id===data.id&&m.available);
 if(!row)throw new WorkspaceHttpError(403,'Selected lane is not admitted for direct chat');
 if(Object.keys(data).length!==2||typeof data.prompt!=='string'||!data.prompt.trim()||data.prompt.length>4000)
  throw new WorkspaceHttpError(400,'One question of up to 4000 characters is required');
 try{
  const reply=object(unwrap(await sdk.invoke({capability:'echo.llm.call',idempotency_key:randomUUID(),
   reason:'Explicit owner single-message model selection',params:{provider:row.provider,model:row.model,prompt:data.prompt,
    max_tokens:2048,temperature:0.3,purpose:'Prime direct chat',allow_reroute:false}},{timeoutMs:90000})));
  if(reply.ok!==true||reply.served_mismatch||reply.provider!==row.provider||reply.model!==row.model||
   typeof reply.text!=='string'||!reply.text.trim()||reply.text.length>65536)throw new Error('Unverified reply');
  return {id:row.id,text:reply.text};
 }catch{throw new WorkspaceHttpError(502,'No verified reply from the selected model. No retry was made.');}
}
