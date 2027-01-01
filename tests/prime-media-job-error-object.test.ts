import {describe,expect,it} from 'vitest';
import type {Json} from '../src/prime/hub.js';
import {MediaCollector,defaultMediaConfig,type InvokeKind} from '../src/prime/media-collect.js';
import {MediaJobs,type InvokeOutcome} from '../src/prime/media-jobs.js';
import {MediaOutcomes} from '../src/prime/media-outcomes.js';

const requestId='abcdef12-3456-7890-abcd-ef1234567890';
// This capability has a status reader, so a queued first answer is followed.
const IMAGE='echo.media.image_generate';
const billing='HTTP 402 payment required';
const queued:InvokeOutcome={ok:true,body:{job_id:'job-1',status:'queued'}};

/** Runs one request; each call to the gate takes the next of `answers`. */
async function run(kind:InvokeKind,...answers:InvokeOutcome[]){
 const config=defaultMediaConfig(),outcomes=new MediaOutcomes({now:()=>0});
 let calls=0;
 const jobs=new MediaJobs({
  invoke:async()=>answers[calls++],
  describe:()=>({kind,provider:'fixture',label:'Fixture',callKind:'openai_compat'}),
  config,collector:new MediaCollector({config}),outcomes,owner:'owner',
  now:()=>0,sleep:async()=>{},
 });
 const view=await jobs.execute(requestId,IMAGE,{prompt:'a red fox'});
 return {view,calls,last:outcomes.last(IMAGE),callKind:outcomes.callKind('openai_compat')};
}
const answered=(body:Json):InvokeOutcome=>({ok:true,body});

describe('an error object in the answer of a tool that makes no media',()=>{
 it.each([
  {message:billing,category:'billing'},
  {message:'HTTP 401 unauthorized',category:'auth'},
  {message:'HTTP 503 from the provider',category:'transient'},
  {message:'the request was declined',category:'refused'},
 ])('is recorded as the same text would be: $category',async({message,category})=>{
  const answer={error:{message,code:7}};
  const seen=await run('other',answered(answer));
  expect(seen.view.state).toBe('returned');
  expect(seen.view.result).toEqual(answer);
  expect(seen.last).toMatchObject({category,reason:message,ok:0,failed:1});
  expect(seen.callKind).toBeUndefined();
  const text=await run('other',answered({error:message}));
  expect(seen.last).toEqual(text.last);
 });

 it.each([
  {name:'null',error:null},{name:'empty text',error:''},{name:'an empty object',error:{}},
  {name:'an empty message',error:{message:''}},{name:'a message without text',error:{message:7}},
 ])('is no failure without a reason: $name',async({error})=>{
  const seen=await run('other',answered({text:'complete',error}));
  expect(seen.view.state).toBe('returned');
  expect(seen.last).toMatchObject({category:'ok',ok:1,failed:0});
  expect(seen.callKind).toMatchObject({supported:true});
 });
});

describe('an error object in the answer of a media tool',()=>{
 it('is the recorded reason when no media came back',async()=>{
  const seen=await run('image',answered({error:{message:billing}}));
  expect(seen.view).toMatchObject({state:'returned',mediaErrorKind:'no_media'});
  expect(seen.last).toMatchObject({category:'billing',reason:billing,ok:0,failed:1});
 });

 it('does not blame the tool for a file Prime could not store',async()=>{
  const file=Buffer.alloc(64,7).toString('base64');
  // Uploads are off here, so the file is found but cannot be stored.
  const seen=await run('image',answered({b64_json:file,error:{message:billing}}));
  expect(seen.view).toMatchObject({state:'returned',mediaErrorKind:'unreadable'});
  expect(seen.last).toMatchObject({category:'ok',ok:1,failed:0});
 });
});

describe('a media job that ended with an error',()=>{
 const ends=(body:Json):{name:string;answers:InvokeOutcome[]}[]=>[
  {name:'in the first answer',answers:[answered(body)]},
  {name:'in a status read',answers:[queued,answered(body)]},
  {name:'in a refused status read',
   answers:[queued,{ok:false,refused:true,detail:'the gate refused',body}]},
 ];
 const statuses=['failed','cancelled','expired','rejected'];

 it.each(statuses.flatMap(status=>[
  ...ends({status,error:{message:billing}}).map(end=>({...end,status,error:'object'})),
  ...ends({status,error:billing}).map(end=>({...end,status,error:'text'})),
 ]))('gives the reason: $status $name, error as $error',async({status,answers})=>{
  const seen=await run('image',...answers);
  expect(seen.calls).toBe(answers.length);
  expect(seen.view.state).toBe('blocked');
  expect(seen.view.detail)
   .toBe('Fixture reported the job '+status+': '+billing+'. Nothing was retried.');
  expect(seen.last).toMatchObject({category:'billing',ok:0,failed:1});
  expect(seen.last?.reason).toContain(billing);
 });

 const message=billing+' for password: plain-value';
 it.each(ends({status:'failed',error:{message}}))('redacts the reason $name',async({answers})=>{
  const seen=await run('image',...answers);
  expect(seen.view.detail).toContain(billing+' for password: [REDACTED]');
  expect(seen.last?.reason).toContain(billing+' for password: [REDACTED]');
  expect(JSON.stringify([seen.view,seen.last])).not.toContain('plain-value');
 });

 it('redacts the recorded reason of an answer without a status',async()=>{
  for(const kind of ['other','image'] as const){
   const seen=await run(kind,answered({error:{message}}));
   expect(seen.last?.reason).toBe(billing+' for password: [REDACTED]');
  }
 });
});
