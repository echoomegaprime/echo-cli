import {describe,expect,it} from 'vitest';
import {PrimeHub,type Capability,type Json,type SdkBroker} from '../src/prime/hub.js';
import {defaultMediaConfig} from '../src/prime/media-collect.js';

const STATUS='echo.media.job_status',IMAGE='echo.media.image_generate';
const SPEECH='echo.cartesia.tts',CONVERT='echo.acme.convert';
const TRANSCRIBE='echo.elevenlabs.speech_to_text.stt';
const cap=(id:string,category:string):Capability=>
 ({id,registered:true,health:'green',category,description:'fixture'});

/** Runs one reviewed request; the SDK stand-in gives `answers` in order and notes what was called. */
async function run(name:string,category:string,args:Json,answers:Json[]){
 const called:string[]=[];
 const sdk={
  search:async()=>[],
  read:async(id:string)=>
   ({registration_state:'registered',health_status:'green',capability:{id}}),
  invoke:async(request:{capability:string})=>{
   called.push(request.capability);return answers.shift();
  },
 } as unknown as SdkBroker;
 let now=Date.parse('2026-11-06T12:00:00Z');
 const hub=new PrimeHub({
  capabilities:[cap(name,category)],sdk,mediaConfig:defaultMediaConfig(),
  mediaClock:{now:()=>now,sleep:async ms=>{now+=ms;}},
 });
 const ticket=await hub.prepare({target:'sdk',name,arguments:args});
 return {result:await hub.execute(ticket.id,ticket.digest),called};
}

describe('a request that only looks up a job',()=>{
 const lookups=[
  STATUS,'echo.image.qwen.status','echo.acme.render-status','echo.acme.status.read',
 ];
 const cases=lookups.flatMap(name=>['job_id','id'].flatMap(field=>
  ['queued','running','processing','done'].map(status=>({name,field,status}))));

 it.each(cases)('returns the answer of $name with $field and $status',async seen=>{
  const answer={ok:true,[seen.field]:'job-1',status:seen.status};
  const {result,called}=await run(seen.name,'tools',{job_id:'job-1'},[{...answer}]);
  expect(result).toMatchObject({state:'returned',job:{polls:0}});
  expect(result.result).toEqual(answer);
  expect(result).not.toHaveProperty('detail');
  expect(result).not.toHaveProperty('job.howToCheck');
  expect(called).toEqual([seen.name]);
 });
});

describe('a request that starts a job',()=>{
 it.each([
  {name:SPEECH,category:'voice',rest:{status:'queued'}},
  {name:SPEECH,category:'voice',rest:{}},
  {name:CONVERT,category:'tools',rest:{status:'running'}},
  {name:TRANSCRIBE,category:'voice',rest:{status:'processing'}},
  // Only the whole part `status` names a lookup.
  {name:'echo.acme.statuses',category:'tools',rest:{status:'queued'}},
 ])('stays submitted: $name with $rest',async({name,category,rest})=>{
  const answer={ok:true,job_id:'job-2',...rest};
  const {result,called}=await run(name,category,{text:'hello'},[answer]);
  expect(result).toMatchObject({
   state:'submitted',job:{followable:false,providerJobId:'job-2'},
  });
  expect(called).toEqual([name]);
 });

 it('is still followed through the status capability on the on-prem router',async()=>{
  const {result,called}=await run(IMAGE,'image',{prompt:'a red fox'},[
   {ok:true,job_id:'job-3',status:'queued'},
   {ok:true,job_id:'job-3',status:'running'},
   {ok:true,job_id:'job-3',status:'done'},
  ]);
  expect(result).toMatchObject({
   state:'returned',job:{polls:2,providerJobId:'job-3',statusCapability:STATUS},
  });
  expect(called).toEqual([IMAGE,STATUS,STATUS]);
 });
});
