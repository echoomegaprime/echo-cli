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
const admission={contractSha256:'a'.repeat(64),admissionId:'prime-test-only'};
const contract={ok:true,service:'echo-core',contract:'echo-code/v1',...admission,enabled:true,model:'qwen2.5-coder:7b',requiredScope:'coding.invoke',execution:'inference_only',modes:['read-only','propose'],defaultMode:'read-only',maxContextBytes:98304,maxTokens:2048,deadlineSeconds:30,paidFallback:false,automaticMemory:false,toolsExecutedBy:'client',sessionDurability:'client',cancellation:'best_effort',requestIdSemantics:'correlation_only_no_automatic_retry'};
const envelope=(body:unknown)=>({ok:true,sdk_result:{status:'ok',result:{status_code:200,body}}});
const dirs:string[]=[];
afterEach(()=>{while(dirs.length)rmSync(dirs.pop()!,{recursive:true,force:true});});

function hooks(context:string){
 return new PrimeAutonomyHooks(new EcfTools(new ContinuityClient(async()=>envelope({ok:true,service:'echo-continuity-fabric-mcp',result:{ready:true,context,ambiguous:false}}))));
}
function router(answers:string[],seen:Message[][]){
 let turnIndex=0;
 return {models:{defaultId:'qwen',auto:{enabled:false,declineTo:'none'},config:{model:'qwen2.5-coder:7b'},sessionModel:()=>'qwen2.5-coder:7b',turn:()=>({model:{next:async(messages:Message[])=>{seen.push(structuredClone(messages));return {action:'final',content:answers[Math.min(turnIndex++,answers.length-1)]};}},answered:()=>{},info:()=>({})})}} as unknown as ModelRouter;
}
function host(answers:string[],seen:Message[][]){
 let turnIndex=0;
 const invoke:CodingInvoker=async request=>{
  if(request.capability==='echo.core.coding.contract')return envelope(contract);
  seen.push(structuredClone(request.params.messages as Message[]));
  return envelope({ok:true,service:'echo-core',contract:'echo-code/v1',...admission,model:contract.model,sessionId:request.params.sessionId,requestId:request.params.requestId,workspaceId:request.params.workspaceId,mode:request.params.mode,action:{action:'final',content:answers[Math.min(turnIndex++,answers.length-1)]},execution:'inference_only',sourceWritten:false,memoryWritten:false,answerVerification:'unverified_model_text'});
 };
 return {invoke,admission};
}

describe.each([['model router',router],['authenticated host',host]] as const)('%s prepared context verification',(_name,attach)=>{
 it('repeats the chat claim result and does not send prepared context to the account model',async()=>{
  const root=mkdtempSync(join(tmpdir(),'prime-verify-')),state=mkdtempSync(join(tmpdir(),'prime-verify-state-'));dirs.push(root,state);
  const seen:Message[][]=[],context=`Earlier work: ${RUN} finished in 47 minutes.`;
  const chat=new SharedChat({workspace:new Workspace(root,[state]),store:new SessionStore(state),...attach([`The earlier run ${RUN} finished in 47 minutes.`],seen),autonomyHooks:hooks(context)});
  const reply=await chat.submit({requestId:randomUUID(),prompt:'How did the earlier run go?'});
  const callsBeforeVerify=seen.length;
  const verified=await chat.verify({requestId:randomUUID(),sessionId:reply.sessionId});
  expect(verified.summary).toEqual({total:2,verified:2,unverified:0});
  expect(verified.claims.every(claim=>claim.verified)).toBe(true);
  expect(verified.claims.every(claim=>claim.source==='the prepared turn context')).toBe(true);
  expect(seen.slice(callsBeforeVerify).flat().map(message=>message.content).join('\n')).not.toContain(context);
 });

 it('uses only the latest context and the first 28000 characters',async()=>{
  const root=mkdtempSync(join(tmpdir(),'prime-verify-')),state=mkdtempSync(join(tmpdir(),'prime-verify-state-'));dirs.push(root,state);
  const seen:Message[][]=[],first=`${RUN} finished in 47 minutes.`,second='run_newer9 finished in 12 minutes.';
  const autonomyHooks=hooks(first);
  let hookTurn=0;
  vi.spyOn(autonomyHooks,'before').mockImplementation(async()=>({context:hookTurn++===0?first:`${'x'.repeat(28000)}${second}`,activity:[]}));
  const chat=new SharedChat({workspace:new Workspace(root,[state]),store:new SessionStore(state),...attach([`The earlier run ${RUN} finished in 47 minutes.`,`The earlier run ${RUN} finished in 47 minutes; the newer run run_newer9 finished in 12 minutes.`],seen),autonomyHooks});
  const firstReply=await chat.submit({requestId:randomUUID(),prompt:'First'});
  const secondReply=await chat.submit({requestId:randomUUID(),prompt:'Second',sessionId:firstReply.sessionId},undefined,{});
  expect(secondReply.claims?.verified).toBe(0);
  const verified=await chat.verify({requestId:randomUUID(),sessionId:secondReply.sessionId});
  expect(verified.claims.map(claim=>[claim.value,claim.verified])).toEqual([[RUN,false],['47 minutes',false],['run_newer9',false],['12 minutes',false]]);
  expect(verified.claims.every(claim=>claim.source===null)).toBe(true);
 });
});
