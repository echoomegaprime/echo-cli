import {afterEach,describe,expect,it,vi} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {SharedChat} from '../src/prime/chat.js';
import {PrimeAutonomyHooks} from '../src/prime/autonomy-hooks.js';
import {EcfTools} from '../src/code/tools/ecf.js';
import {ContinuityClient} from '../src/code/continuity.js';
import {Workspace} from '../src/code/workspace.js';
import {SessionStore,type Message} from '../src/code/sessions.js';
import type {ModelRouter} from '../src/code/model-factory.js';
import type {CodingInvoker} from '../src/code/shared.js';

const RUN='run_7f3k9q2m',INVENTED='run_4h8j2n6p';
const CONTEXT='Earlier work:\n'+RUN+' finished in 47 minutes.';
const ANSWER='The earlier run '+RUN+' finished in 47 minutes.';
const admission={contractSha256:'a'.repeat(64),admissionId:'prime-test-only'};
const contract={ok:true,service:'echo-core',contract:'echo-code/v1',...admission,
 enabled:true,model:'qwen2.5-coder:7b',requiredScope:'coding.invoke',execution:'inference_only',
 modes:['read-only','propose'],defaultMode:'read-only',maxContextBytes:98304,maxTokens:2048,
 deadlineSeconds:30,paidFallback:false,automaticMemory:false,toolsExecutedBy:'client',
 sessionDurability:'client',cancellation:'best_effort',
 requestIdSemantics:'correlation_only_no_automatic_retry'};
const envelope=(body:unknown)=>({ok:true,
 sdk_result:{status:'ok',result:{status_code:200,body}}});
const dirs:string[]=[];
afterEach(()=>{while(dirs.length)rmSync(dirs.pop()!,{recursive:true,force:true});});

function continuity(){
 return new PrimeAutonomyHooks(new EcfTools(new ContinuityClient(async()=>envelope({ok:true,
  service:'echo-continuity-fabric-mcp',result:{ready:true,context:CONTEXT,ambiguous:false}}))));
}
function routed(answer:string,seen:Message[][]){
 const next=async(messages:Message[])=>{
  seen.push(structuredClone(messages));return {action:'final',content:answer};
 };
 return {models:{defaultId:'qwen',auto:{enabled:false,declineTo:'none'},
  sessionModel:()=>'fixture',
  turn:()=>({model:{next},answered:()=>{},info:()=>({})})} as unknown as ModelRouter};
}
function hosted(answer:string,seen:Message[][]){
 const invoke:CodingInvoker=async r=>{
  if(r.capability==='echo.core.coding.contract')return envelope(contract);
  seen.push(structuredClone(r.params.messages as Message[]));
  return envelope({ok:true,service:'echo-core',contract:'echo-code/v1',...admission,
   model:contract.model,sessionId:r.params.sessionId,requestId:r.params.requestId,
   workspaceId:r.params.workspaceId,mode:r.params.mode,action:{action:'final',content:answer},
   execution:'inference_only',sourceWritten:false,memoryWritten:false,
   answerVerification:'unverified_model_text'});
 };
 return {invoke,admission};
}

describe.each([['model router',routed],['authenticated host',hosted]] as const)(
 'continuity context as claim evidence on the %s path',(_name,attach)=>{
  async function ask(answer:string,autonomyHooks?:PrimeAutonomyHooks){
   const root=mkdtempSync(join(tmpdir(),'prime-claims-'));
   const state=mkdtempSync(join(tmpdir(),'prime-claims-state-'));dirs.push(root,state);
   const seen:Message[][]=[];
   const chat=new SharedChat({workspace:new Workspace(root,[state]),
    store:new SessionStore(state),...attach(answer,seen),...(autonomyHooks?{autonomyHooks}:{})});
   const reply=await chat.submit({requestId:randomUUID(),prompt:'How did the earlier run go?'});
   expect(reply.status).toBe('completed');expect(seen).toHaveLength(1);
   return {claims:reply.claims!,first:seen[0].map(m=>m.content).join('\n')};
  }
  it('verifies a run id and a duration the model read from the prepared context',async()=>{
   const {claims,first}=await ask(ANSWER,continuity());
   expect(first).toContain(RUN);expect(first).toContain('47 minutes');
   expect(claims).toMatchObject({total:2,verified:2,unverified:[]});
  });
  it('still reports values that are in no evidence',async()=>{
   const {claims}=await ask(ANSWER+' Then '+INVENTED+' took 93 minutes.',continuity());
   expect(claims).toMatchObject({total:4,verified:2});
   expect(claims.unverified.map(c=>c.value)).toEqual([INVENTED,'93 minutes']);
  });
  it('reports the same values as unverified without autonomy hooks',async()=>{
   const {claims,first}=await ask(ANSWER);
   expect(first).not.toContain(RUN);
   expect(claims).toMatchObject({total:2,verified:0});
   expect(claims.unverified.map(c=>c.value)).toEqual([RUN,'47 minutes']);
  });
  it('does not count context that was cut off before it reached the model',async()=>{
   const hooks=continuity();
   vi.spyOn(hooks,'before').mockResolvedValue({context:'x'.repeat(28000)+CONTEXT,activity:[]});
   const {claims,first}=await ask(ANSWER,hooks);
   expect(first).not.toContain(RUN);
   expect(claims).toMatchObject({total:2,verified:0});
  });
 });
