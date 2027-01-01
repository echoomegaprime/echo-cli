import {describe,expect,it} from 'vitest';
import type {Json} from '../src/prime/hub.js';
import {MediaCollector,defaultMediaConfig,type InvokeKind} from '../src/prime/media-collect.js';
import {MediaJobs} from '../src/prime/media-jobs.js';

const requestId='abcdef12-3456-7890-abcd-ef1234567890';
// This capability has a status reader, so a followed job would show up as a second call.
const IMAGE='echo.media.image_generate';
const reason='the queue was cleared by the operator';

/** Runs one request whose provider gives `answer`; returns the first reply, the later status and the calls. */
async function run(kind:InvokeKind,answer:Json){
 const config=defaultMediaConfig(),called:string[]=[];
 const jobs=new MediaJobs({
  invoke:async capability=>{called.push(capability);return {ok:true as const,body:answer};},
  describe:()=>({kind,provider:'fixture',label:'Fixture'}),
  config,collector:new MediaCollector({config}),owner:'owner',now:()=>0,
 });
 const executed=await jobs.execute(requestId,IMAGE,{prompt:'a red fox'});
 return {executed,status:jobs.status(requestId),called};
}

describe('a first answer that says the job ended without a result',()=>{
 const statuses=['cancelled','canceled','expired','rejected'];
 const cases=statuses.flatMap(status=>[
  {name:status+' with a job id',status,id:{job_id:'job-1'}},
  {name:status+' without a job id',status,id:{}},
 ]);

 it.each(cases)('ends a media request as blocked: $name',async({status,id})=>{
  const seen=await run('image',{...id,status,error:reason});
  expect(seen.executed).toMatchObject({state:'blocked',requestId});
  expect(seen.executed.detail).toContain(status);
  expect(seen.executed.detail).toContain(reason);
  expect(seen.executed).not.toHaveProperty('mediaErrorKind');
  expect(seen.status).toEqual(seen.executed);
  expect(seen.called).toEqual([IMAGE]);
 });

 it('is blocked without a reason when the answer gives none',async()=>{
  const {executed}=await run('video',{status:'Expired'});
  expect(executed.state).toBe('blocked');
  expect(executed.detail).toBe('Fixture reported the job expired. Nothing was retried.');
 });

 it.each(statuses)('stays the full answer of a tool that makes no media: %s',async status=>{
  const answer={job_id:'job-1',status,error:reason};
  const seen=await run('other',answer);
  expect(seen.executed).toMatchObject({state:'returned',result:answer});
  expect(seen.executed.result).toEqual(answer);
  expect(seen.status).toEqual(seen.executed);
  expect(seen.called).toEqual([IMAGE]);
 });
});

describe('media answers that are still returned',()=>{
 it('has no status and no file',async()=>{
  const {executed,called}=await run('image',{note:'nothing was made'});
  expect(executed).toMatchObject({state:'returned',mediaErrorKind:'no_media'});
  expect(called).toEqual([IMAGE]);
 });

 it('holds a file beside a cancelled status',async()=>{
  const file=Buffer.alloc(64,7).toString('base64');
  const {executed}=await run('image',{status:'cancelled',b64_json:file});
  // Uploads are off here, so the file is found but cannot be stored.
  expect(executed).toMatchObject({state:'returned',mediaErrorKind:'unreadable'});
 });
});
