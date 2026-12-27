import {describe,expect,it,vi} from 'vitest';
import {DEFAULT_ADK,type AdkClient} from '../src/prime/agents.js';
import {DEFAULT_BOTS,type BotsClient} from '../src/prime/bots.js';
import {
 AutoAgents,type ResolvedCapability,type ToolContext,
} from '../src/code/tools/autoagents.js';

type Doc=Record<string,any>;
const CAP='echo.knowledge.search',BOT='b'.repeat(32);
const ctx:ToolContext={
 owner:true,prompt:'Delegate the parts.',sessionId:'session',requestId:'turn',
};
const plain:Doc={capabilities:[]},missing:Doc={capabilities:['echo.not.real']};
const full={status:429,code:'queue_full'};

/** In-memory client stand-ins; every write goes through a spy. */
function fixture(){
 let next=0;const id=()=>(++next).toString(16).padStart(32,'0');
 const agents=new Map<string,Doc>(),bots=new Map<string,Doc>(),events=new Map<string,Doc>();
 const known=new Set([CAP]);
 const createAgent=vi.fn(async(definition:Doc)=>{
  agents.set(definition.name,definition);return definition;
 });
 const create=vi.fn(async(body:Doc)=>{
  const bot:Doc={...body,bot_id:id(),status:'paused'};bots.set(bot.bot_id,bot);return bot;
 });
 const event=vi.fn(async(botId:string,input:Doc)=>{
  const previous=events.get(input.event_id);
  if(previous)return {...previous,duplicate:true};
  const receipt:Doc={botId,runId:id(),messageId:id(),status:'queued',duplicate:false};
  events.set(input.event_id,receipt);return receipt;
 });
 const resolve=vi.fn(async(cap:string):Promise<ResolvedCapability|undefined>=>
  known.has(cap)?{id:cap,tier:0}:undefined);
 const adk={
  config:DEFAULT_ADK,createAgent,
  agents:async()=>({agents:[...agents.values()]}),
  agent:async(name:string)=>agents.get(name),
  status:async(runId:string)=>({runId,status:'done',done:true,steps:[]}),
 } as unknown as AdkClient;
 const service={
  config:DEFAULT_BOTS,create,event,
  list:async()=>({bots:[...bots.values()]}),
  get:async(botId:string)=>bots.get(botId),
  resume:async(botId:string)=>({...bots.get(botId),status:'idle'}),
 } as unknown as BotsClient;
 const auto=new AutoAgents({adk,bots:service,caps:{resolve,search:async()=>[]}});
 const delegate=(task_key:string,agent_definition:Doc=plain,text='Analyze.')=>
  auto.delegateTask({task_key,text,agent_definition},ctx);
 /** Admits `count` new tasks and checks that each has a run of its own. */
 const admit=async(count:number)=>{
  const runs=new Set<unknown>();
  for(let i=0;i<count;i++)runs.add((await delegate('valid-'+i)).runId);
  expect(runs.size).toBe(count);expect(runs.has(undefined)).toBe(false);
 };
 return {auto,agents,bots,known,createAgent,create,event,resolve,delegate,admit};
}

describe('delegate_task slots of refused calls',()=>{
 it.each([
  ['unknown_capability',missing],
  ['approval_required',{...plain,budget:{max_cost_usd:1}}],
  ['invalid',{...plain,role:'wizard'}],
 ] as [string,Doc][])('does not count calls refused with %s',async(code,definition)=>{
  const f=fixture();
  for(let i=0;i<6;i++){
   await expect(f.delegate('refused-'+i,definition)).rejects.toMatchObject({code});
  }
  for(const write of [f.createAgent,f.create,f.event])expect(write).not.toHaveBeenCalled();
  await f.admit(6);
  await expect(f.delegate('seventh')).rejects.toMatchObject(full);
  expect(f.event).toHaveBeenCalledTimes(6);
 });
 it('does not count tasks an existing bot may not run without approval',async()=>{
  const f=fixture();
  f.agents.set('worker',{name:'worker',capabilities:[],lane:{budget:{max_cost_usd:0}}});
  f.bots.set(BOT,{
   bot_id:BOT,agent:'worker',status:'idle',lease:{scopes:[]},daily_cost_cap_usd:1,
  });
  for(let i=0;i<6;i++){
   const args={task_key:'gated-'+i,text:'Analyze.',bot_id:BOT};
   expect(await f.auto.delegateTask(args,ctx)).toMatchObject({status:'gated'});
  }
  expect(f.event).not.toHaveBeenCalled();
  await f.admit(6);
 });
 it('keeps the slot of an admitted task when a later identical call is refused',async()=>{
  const f=fixture(),definition={capabilities:[CAP]};
  expect((await f.delegate('admitted',definition)).runId).toBeTruthy();
  f.known.delete(CAP);
  await expect(f.delegate('admitted',definition)).rejects
   .toMatchObject({code:'unknown_capability'});
  await expect(f.delegate('admitted',definition,'Changed.')).rejects
   .toMatchObject({status:409,code:'conflict'});
  await f.admit(5);
  await expect(f.delegate('seventh')).rejects.toMatchObject(full);
 });
 it.each(['createAgent','create','event'] as const)(
  'keeps the slot when %s was attempted and failed',async write=>{
   const f=fixture();f[write].mockRejectedValueOnce(new Error('Outcome unknown'));
   await expect(f.delegate('uncertain')).rejects.toThrow('Outcome unknown');
   await f.admit(5);
   await expect(f.delegate('seventh')).rejects.toMatchObject(full);
  });
 it('admits only six of seven concurrent calls',async()=>{
  const f=fixture(),calls=Array.from({length:7},(_,i)=>f.delegate('part-'+i));
  const settled=await Promise.allSettled(calls);
  expect(settled.filter(call=>call.status==='fulfilled')).toHaveLength(6);
  expect(settled[6]).toMatchObject({status:'rejected',reason:full});
  expect(f.event).toHaveBeenCalledTimes(6);
 });
 it('counts a key until the last of its calls has been refused',async()=>{
  const f=fixture();let open!:(found:undefined)=>void;
  const held=new Promise<undefined>(resolve=>{open=resolve;});
  f.resolve.mockResolvedValueOnce(undefined).mockReturnValueOnce(held);
  const first=f.delegate('shared',missing),second=f.delegate('shared',missing);
  await expect(first).rejects.toMatchObject({code:'unknown_capability'});
  await f.admit(5);
  await expect(f.delegate('sixth')).rejects.toMatchObject(full);
  open(undefined);
  await expect(second).rejects.toMatchObject({code:'unknown_capability'});
  expect((await f.delegate('sixth')).runId).toBeTruthy();
 });
});
