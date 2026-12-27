import {describe,expect,it,vi} from 'vitest';
import {AdkError,DEFAULT_ADK,type AdkClient,type AdkRunStatus} from '../src/prime/agents.js';
import {DEFAULT_BOTS,type BotsClient} from '../src/prime/bots.js';
import {AutoAgents,type CapabilityLookup,type ToolContext} from '../src/code/tools/autoagents.js';

const RUN='a'.repeat(32),BOT='b'.repeat(32),MESSAGE='c'.repeat(32);
const ctx:ToolContext={owner:true,prompt:'Delegate one part.',sessionId:'session',requestId:'turn'};
const ids={runId:RUN,botId:BOT,messageId:MESSAGE,eventId:expect.stringMatching(/^delegate-/)};
type Read=(signal?:AbortSignal)=>Promise<AdkRunStatus>;
const seen=(status:string):Read=>async()=>({runId:RUN,status,done:false,steps:[]});
const finished:Read=async()=>({
 runId:RUN,status:'done',done:true,steps:[{kind:'final',ok:true,data:{text:'Worker result'}}],
});
const refused:Read=async()=>{throw new AdkError(502,'Run status service is unavailable');};
/** Settles only when its signal is cancelled, like a request to a slow service. */
const held:Read=signal=>new Promise((_resolve,reject)=>{
 const stop=()=>reject(new AdkError(499,'Interrupted'));
 if(signal?.aborted)stop();else signal?.addEventListener('abort',stop,{once:true});
});

/** Client stand-ins: each status read takes the next entry, and the last entry repeats. */
function fixture(...reads:Read[]){
 let next=0;
 const status=vi.fn((_run:unknown,signal?:AbortSignal)=>
  reads[Math.min(next++,reads.length-1)](signal));
 const event=vi.fn(async()=>({runId:RUN,messageId:MESSAGE,status:'queued',duplicate:false}));
 const agent=async()=>({name:'worker',capabilities:[],lane:{budget:{max_cost_usd:0}}});
 const get=async()=>({
  bot_id:BOT,agent:'worker',status:'idle',lease:{scopes:[]},daily_cost_cap_usd:0,
 });
 const adk={config:DEFAULT_ADK,agent,status} as unknown as AdkClient;
 const bots={config:DEFAULT_BOTS,get,event} as unknown as BotsClient;
 const caps:CapabilityLookup={resolve:async()=>undefined,search:async()=>[]};
 const auto=new AutoAgents({adk,bots,caps});
 const delegate=(wait_ms?:number,signal?:AbortSignal)=>auto.delegateTask(
  {task_key:'part',text:'Analyze.',bot_id:BOT,...(wait_ms===undefined?{}:{wait_ms})},
  {...ctx,signal});
 return {delegate,status,event};
}

describe('delegate_task when its wait ends',()=>{
 it.each([['queued',100],['running',100],['queued',400],['running',400]] as const)(
  'returns the observed %s run without an error after %i ms',async(status,wait)=>{
   const f=fixture(seen(status),held),result=await f.delegate(wait);
   expect(result).toMatchObject({...ids,status,done:false});
   expect(result).not.toHaveProperty('error');
   expect(result.summary).toContain('use bot_run_status');
   expect(f.status).toHaveBeenCalledTimes(2);expect(f.event).toHaveBeenCalledOnce();
  });
 it('reports the outcome as unavailable when no read ever succeeded',async()=>{
  const f=fixture(held),result=await f.delegate(100);
  expect(result).toMatchObject({...ids,done:false,error:{code:'status_unavailable'}});
  expect(f.event).toHaveBeenCalledOnce();
 });
 it('keeps a real read failure before the end of the wait as an error',async()=>{
  const f=fixture(seen('running'),refused),result=await f.delegate(4000);
  expect(result).toMatchObject({...ids,done:false,error:{code:'status_unavailable'}});
  expect(result.error?.message).toBe('Run status service is unavailable');
  expect(f.status).toHaveBeenCalledTimes(2);
 });
 it('does not report host cancellation as a successful observation',async()=>{
  const host=new AbortController();
  const cancelled:Read=signal=>{const read=held(signal);host.abort();return read;};
  const f=fixture(seen('running'),cancelled),result=await f.delegate(4000,host.signal);
  expect(result).toMatchObject({...ids,done:false,error:{code:'status_unavailable'}});
  expect(f.status).toHaveBeenCalledTimes(2);
 });
 it('returns a run that finishes within the wait without using up the wait',async()=>{
  const f=fixture(seen('running'),finished),result=await f.delegate(5000);
  expect(result).toMatchObject({...ids,status:'done',done:true,output:'Worker result'});
  expect(result).not.toHaveProperty('error');
  expect(f.status).toHaveBeenCalledTimes(2);expect(f.event).toHaveBeenCalledOnce();
 });
 it.each([undefined,0])('makes exactly one read with wait_ms=%s',async wait=>{
  const f=fixture(seen('running'),held),result=await f.delegate(wait);
  expect(result).toMatchObject({...ids,status:'running',done:false});
  expect(result).not.toHaveProperty('error');
  expect(f.status).toHaveBeenCalledOnce();
 });
});
