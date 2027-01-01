import {describe,expect,it} from 'vitest';
import {AdkClient,type AdkRunStatus} from '../src/prime/agents.js';
import {DEFAULT_BOTS,type BotsClient} from '../src/prime/bots.js';
import {AutoAgents,type CapabilityLookup,type ToolContext} from '../src/code/tools/autoagents.js';

const RUN='a'.repeat(32),BOT='b'.repeat(32),MESSAGE='c'.repeat(32),LIMIT=9600;
const ctx:ToolContext={owner:true,prompt:'Gather it.',sessionId:'session',requestId:'turn'};
const report=(length:number)=>'Report sentence. '.repeat(700).slice(0,length);

/** A service whose only run is finished and has `text` as its final text. */
function fixture(text:string){
 const run:AdkRunStatus={
  runId:RUN,status:'done',done:true,steps:[{kind:'final',ok:true,data:{text}}],
 };
 const adk=new AdkClient();
 adk.status=async()=>run;
 adk.agent=async()=>({name:'worker',capabilities:[],lane:{budget:{max_cost_usd:0}}});
 const get=async()=>({
  bot_id:BOT,agent:'worker',status:'idle',lease:{scopes:[]},daily_cost_cap_usd:0,
 });
 const event=async()=>({runId:RUN,messageId:MESSAGE,status:'queued',duplicate:false});
 const bots={config:DEFAULT_BOTS,get,event} as unknown as BotsClient;
 const caps:CapabilityLookup={resolve:async()=>undefined,search:async()=>[]};
 return new AutoAgents({adk,bots,caps});
}

const reads:[string,string,(auto:AutoAgents)=>Promise<unknown>][]=[
 ['bot_run_status','bot_run',auto=>auto.runStatus({run_id:RUN},ctx)],
 ['bot_run_status with a wait','bot_run',auto=>auto.runStatus({run_id:RUN,wait_ms:1000},ctx)],
 ['delegate_task','delegated_task',auto=>auto.delegateTask(
  {task_key:'part',text:'Analyze.',bot_id:BOT},ctx)],
];

describe.each(reads)('final text returned by %s',(_name,kind,read)=>{
 it.each([LIMIT+1,11000])('ends with an ellipsis when %i characters are cut',async length=>{
  const text=report(length),result=await read(fixture(text));
  expect(result).toMatchObject({kind,runId:RUN,status:'done',done:true});
  expect((result as {output:string}).output).toBe(text.slice(0,LIMIT)+'…');
 });

 it.each([20,LIMIT-1,LIMIT])('is unchanged at %i characters',async length=>{
  const text=report(length),result=await read(fixture(text));
  expect(result).toMatchObject({kind,runId:RUN,status:'done',done:true});
  expect((result as {output:string}).output).toBe(text);
 });

 it('is redacted before it is shortened',async()=>{
  const result=await read(fixture('password=plain-sample '+'x'.repeat(LIMIT)));
  const start='password=[REDACTED] ';
  expect((result as {output:string}).output)
   .toBe(start+'x'.repeat(LIMIT-start.length)+'…');
 });
});
