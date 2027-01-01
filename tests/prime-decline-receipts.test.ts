import {afterEach,describe,expect,it,vi} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {SharedChat} from '../src/prime/chat.js';
import type {PrimeAutonomyHooks} from '../src/prime/autonomy-hooks.js';
import {Workspace} from '../src/code/workspace.js';
import {SessionStore,type Message} from '../src/code/sessions.js';
import {DEFAULT_MODELS,ModelRouter,type ModelId} from '../src/code/model-factory.js';
import {ProviderDeclinedError} from '../src/code/providers.js';
import type {Action,Model} from '../src/code/model.js';
import type {AutoAgents} from '../src/code/tools/autoagents.js';

const RUNS:Record<string,string>={first:'b1'.repeat(16),second:'c2'.repeat(16)};
const HEAD='ROLE METHOD FIRST LINE',TAIL='run_7f3k9q2m',PROMPT='Delegate both release checks.';
const RECEIPTS='Previously returned bot operation receipts';
const ANSWER=`Runs ${RUNS.first} and ${RUNS.second} are queued; ${TAIL} is older.`;
const dirs:string[]=[];
afterEach(()=>{
 vi.restoreAllMocks();
 while(dirs.length)rmSync(dirs.pop()!,{recursive:true,force:true});
});

const hostContext=(size:number)=>
 `${HEAD}\n`+'x'.repeat(size-HEAD.length-TAIL.length-2)+`\n${TAIL}`;
const delegate=(key:string,text:string):Action=>
 ({action:'tool',tool:'delegate_task',args:{task_key:key,text}});

/** GPT runs the given actions and then declines; Qwen answers at once. */
function fixture(context:string|undefined,vendorActions:Action[]){
 const root=mkdtempSync(join(tmpdir(),'prime-decline-'));
 const state=mkdtempSync(join(tmpdir(),'prime-decline-state-'));dirs.push(root,state);
 const run=vi.fn(async(args:unknown)=>{
  const {task_key:taskKey,text:task}=args as {task_key:string;text:string};
  return {kind:'delegated_task',tool:'delegate_task',taskKey,task,agent:'release-scout',
   runId:RUNS[taskKey],status:'queued',done:false,untrusted:true,summary:'Queued'};
 });
 const autoagents={tools:()=>[{name:'delegate_task',description:'Delegate a bounded task',
  inputSchema:{type:'object'},ownerOnly:true,run}]} as unknown as AutoAgents;
 const autonomyHooks={before:async()=>({context,activity:[]}),after:async()=>[]};
 const seen:Message[][]=[],actions=[...vendorActions];
 const vendor:Model={next:async()=>{
  const action=actions.shift();
  if(action)return action;
  throw new ProviderDeclinedError('gpt',{refused:true,confidence:1,matched:[]});
 }};
 const qwen:Model={next:async messages=>{
  seen.push(structuredClone(messages));return {action:'final',content:ANSWER};
 }};
 const models=new ModelRouter({...DEFAULT_MODELS});
 vi.spyOn(models,'turn').mockImplementation((id:ModelId)=>{
  const info={id,label:id,requested:null,model:null,reported:false,answered:true};
  return {model:id==='qwen'?qwen:vendor,answered:()=>info,info:()=>info};
 });
 const chat=new SharedChat({workspace:new Workspace(root,[state]),store:new SessionStore(state),
  models,autoagents,
  ...(context===undefined?{}:{autonomyHooks:autonomyHooks as unknown as PrimeAutonomyHooks})});
 const submit=()=>chat.submit({requestId:randomUUID(),prompt:PROMPT,provider:'gpt'});
 return {chat,submit,run,seen};
}
const twoTasks=()=>[
 delegate('first','Check one release item. '.repeat(210)),delegate('second','Check the notes.'),
];
/** The host context and the receipts end the system text. */
const hostText=(messages:Message[])=>
 messages[0].content.slice(messages[0].content.indexOf(HEAD));

describe('receipts of bot work after a vendor declined',()=>{
 it.each([[1000,true],[24000,false],[28000,false]])(
  'reach Qwen whole with %i characters of host context',async(size,tailSent)=>{
   const {chat,submit,run,seen}=fixture(hostContext(size),twoTasks());
   const reply=await submit();
   expect(reply).toMatchObject({status:'completed',model:{id:'qwen',declinedBy:'gpt'},
    delegatedTasks:[{runId:RUNS.first},{runId:RUNS.second}]});
   expect(run).toHaveBeenCalledTimes(2);expect(seen).toHaveLength(1);
   const sent=seen[0].map(message=>message.content).join('\n');
   expect(sent).toContain(JSON.stringify(reply.delegatedTasks));
   expect(sent).toContain(HEAD);expect(sent).toContain(PROMPT);
   expect(sent.includes(TAIL)).toBe(tailSent);
   expect(hostText(seen[0]).length).toBeLessThanOrEqual(28000);
   // Only what was sent is evidence, in the reply and in a later verification of it.
   const unverified=tailSent?[]:[TAIL];
   expect(reply.claims?.total).toBe(3);
   expect(reply.claims?.unverified.map(claim=>claim.value)).toEqual(unverified);
   const verified=await chat.verify({requestId:randomUUID(),sessionId:reply.sessionId});
   expect(verified.claims.filter(claim=>!claim.verified).map(claim=>claim.value))
    .toEqual(unverified);
  });
 it('keeps the limit when the receipts are cut at 12000 characters',async()=>{
  const long='Check one release item. '.repeat(300);
  const {submit,seen}=fixture(hostContext(28000),[delegate('first',long),delegate('second',long)]);
  const reply=await submit(),json=JSON.stringify(reply.delegatedTasks);
  expect(json.length).toBeGreaterThan(12000);
  const text=hostText(seen[0]);
  expect(text).toHaveLength(28000);expect(text.endsWith(json.slice(0,12000))).toBe(true);
  expect(reply.claims?.unverified.map(claim=>claim.value)).toEqual([RUNS.second,TAIL]);
 });
 it('count as evidence in a later verification without host context',async()=>{
  const {chat,submit}=fixture(undefined,twoTasks()),reply=await submit();
  expect(reply.claims?.unverified.map(claim=>claim.value)).toEqual([TAIL]);
  const verified=await chat.verify({requestId:randomUUID(),sessionId:reply.sessionId});
  expect(verified.summary).toEqual({total:3,verified:2,unverified:1});
 });
 it('are not mentioned when there are none, and the host context keeps its full room',async()=>{
  const context=hostContext(30000),{submit,run,seen}=fixture(context,[]);
  const reply=await submit();
  expect(reply).toMatchObject({status:'completed',model:{id:'qwen',declinedBy:'gpt'}});
  expect(run).not.toHaveBeenCalled();
  expect(hostText(seen[0])).toBe(context.slice(0,28000));
  expect(seen[0].map(message=>message.content).join('\n')).not.toContain(RECEIPTS);
 });
});
