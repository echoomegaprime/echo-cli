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
import type {CodingInvoker} from '../src/code/shared.js';
import type {ModelRouter} from '../src/code/model-factory.js';

const roots:string[]=[];
afterEach(()=>{while(roots.length)rmSync(roots.pop()!,{recursive:true,force:true});});
const admission={contractSha256:'a'.repeat(64),admissionId:'verify-failed-turn'};
const contract={ok:true,service:'echo-core',contract:'echo-code/v1',...admission,enabled:true,model:'qwen2.5-coder:7b',requiredScope:'coding.invoke',execution:'inference_only',modes:['read-only','propose'],defaultMode:'read-only',maxContextBytes:98304,maxTokens:2048,deadlineSeconds:30,paidFallback:false,automaticMemory:false,toolsExecutedBy:'client',sessionDurability:'client',cancellation:'best_effort',requestIdSemantics:'correlation_only_no_automatic_retry'};
const envelope=(body:unknown)=>({ok:true,sdk_result:{status:'ok',result:{status_code:200,body}}});
const final=(content:string)=>({action:'final',content});

function prepared(contexts:string[]){
 const hooks=new PrimeAutonomyHooks(new EcfTools(new ContinuityClient(async()=>envelope({ok:true,service:'echo-continuity-fabric-mcp',result:{ready:true,context:contexts[0],ambiguous:false}}))));
 let index=0;
 vi.spyOn(hooks,'before').mockImplementation(async()=>({context:contexts[Math.min(index++,contexts.length-1)],activity:[]}));
 return hooks;
}
function router(steps:((messages:Message[])=>unknown)[]):ModelRouter{
 let index=0;
 return {defaultId:'claude',auto:{enabled:false,declineTo:'none'},config:{model:'qwen2.5-coder:7b'},sessionModel:()=> 'claude',turn:()=>({model:{next:async(messages:Message[])=>{
   const step=steps[index++];if(!step) return final('Evidence list complete.');const result=step(messages);if(result instanceof Error)throw result;return result;
  }},answered:()=>{},info:()=>({id:'claude',label:'Claude'})})} as unknown as ModelRouter;
}
function fixture(){
 const root=mkdtempSync(join(tmpdir(),'verify-failed-turn-')),state=mkdtempSync(join(tmpdir(),'verify-failed-turn-state-'));roots.push(root,state);
 return {root,workspace:new Workspace(root,[state]),store:new SessionStore(state)};
}
function host(failStep:boolean){
 let steps=0;
 const invoke:CodingInvoker=async request=>{
  if(request.capability==='echo.core.coding.contract')return envelope(contract);
  steps++;
  if(failStep&&steps===2)throw new Error('host step unavailable');
  return envelope({ok:true,service:'echo-core',contract:'echo-code/v1',...admission,model:contract.model,sessionId:request.params.sessionId,requestId:request.params.requestId,workspaceId:request.params.workspaceId,mode:request.params.mode,action:final('The earlier run run_7f3k9q2m finished in 47 minutes.'),execution:'inference_only',sourceWritten:false,memoryWritten:false,answerVerification:'unverified_model_text'});
 };
 return {invoke,admission};
}

describe('verify after a failed turn',()=>{
 it.each(['router error','authenticated host error'] as const)('keeps the prior report after an %s',async kind=>{
  const f=fixture(),context='The earlier run run_7f3k9q2m finished in 47 minutes.',hooks=prepared([context,'Only the failed run run_4h8j2n6p finished in 3 minutes.']);
  const chat=kind==='router error'
   ?new SharedChat({workspace:f.workspace,store:f.store,models:router([()=>final('The earlier run run_7f3k9q2m finished in 47 minutes.'),()=>final('Evidence list complete.'),()=>new Error('router unavailable'),()=>final('Evidence list complete.')]),autonomyHooks:hooks})
   :new SharedChat({workspace:f.workspace,store:f.store,...host(true),autonomyHooks:hooks});
  const first=await chat.submit({requestId:randomUUID(),prompt:'Report the earlier run.'});
  const before=await chat.verify({requestId:randomUUID(),sessionId:first.sessionId});
  const failed=await chat.submit({requestId:randomUUID(),prompt:'Report the failed run.',sessionId:first.sessionId});
  expect(failed.status).toBe('failed');
  const after=await chat.verify({requestId:randomUUID(),sessionId:first.sessionId});
  expect({answer:after.answer,claims:after.claims,summary:after.summary}).toEqual({answer:before.answer,claims:before.claims,summary:before.summary});
  expect(after.claims.every(claim=>claim.source==='the prepared turn context')).toBe(true);
 });

 it('does not use a declined turn context, and replaces it after a later completion',async()=>{
  const f=fixture(),hooks=prepared(['The earlier run run_7f3k9q2m finished in 47 minutes.','Only the declined run run_4h8j2n6p finished in 3 minutes.','The later run run_newer9 finished in 12 minutes.']);
  const chat=new SharedChat({workspace:f.workspace,store:f.store,models:router([
   ()=>final('The earlier run run_7f3k9q2m finished in 47 minutes.'),
   ()=>final('Evidence list complete.'),
   ()=>final("I'm sorry, but I can't help with that request."),
   ()=>final('Evidence list complete.'),
   ()=>final('The later run run_newer9 finished in 12 minutes.'),
   ()=>final('Evidence list complete.'),
  ]),autonomyHooks:hooks});
  const first=await chat.submit({requestId:randomUUID(),prompt:'Report the earlier run.'});
  const before=await chat.verify({requestId:randomUUID(),sessionId:first.sessionId});
  const failed=await chat.submit({requestId:randomUUID(),prompt:'Report the declined run.',sessionId:first.sessionId});
  expect(failed.status).toBe('failed');
  const afterFailed=await chat.verify({requestId:randomUUID(),sessionId:first.sessionId});
  expect(afterFailed.claims).toEqual(before.claims);
  const later=await chat.submit({requestId:randomUUID(),prompt:'Report the later run.',sessionId:first.sessionId});
  expect(later.status).toBe('completed');
  const afterLater=await chat.verify({requestId:randomUUID(),sessionId:first.sessionId});
  expect(afterLater.claims.map(claim=>[claim.value,claim.verified])).toEqual([['run_newer9',true],['12 minutes',true]]);
  expect(afterLater.claims.every(claim=>claim.source==='the prepared turn context')).toBe(true);
 });
});
