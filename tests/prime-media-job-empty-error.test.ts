import {describe,expect,it} from 'vitest';
import type {Json} from '../src/prime/hub.js';
import {MediaCollector,defaultMediaConfig,type InvokeKind} from '../src/prime/media-collect.js';
import {MediaJobs} from '../src/prime/media-jobs.js';
import {MediaOutcomes} from '../src/prime/media-outcomes.js';

const requestId='abcdef12-3456-7890-abcd-ef1234567890';
const capability='echo.studio.fixture';
const png=Buffer.concat([
 Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(16,2),
]);

async function run(kind:InvokeKind,answer:Json,callKind?:string){
 const config=defaultMediaConfig(),outcomes=new MediaOutcomes({now:()=>0});
 const jobs=new MediaJobs({
  invoke:async()=>({ok:true as const,body:answer}),
  describe:()=>({kind,provider:'fixture',label:'Fixture',...(callKind?{callKind}: {})}),
  config,collector:new MediaCollector({config}),outcomes,owner:'owner',now:()=>0,
 });
 const view=await jobs.execute(requestId,capability,{});
 return {view,outcomes};
}

describe('MediaJobs treats empty answer errors as success indicators',()=>{
 it('records a non-media answer with an empty error as ok and learns its call kind',async()=>{
  const answer={text:'complete',error:''};
  const seen=await run('other',answer,'openai_compat');
  expect(seen.view).toMatchObject({state:'returned',result:answer});
  expect(seen.view.result).toEqual(answer);
  expect(seen.outcomes.last(capability)).toMatchObject({category:'ok',ok:1,failed:0});
  expect(seen.outcomes.demotion(capability,'fixture')).toBeUndefined();
  expect(seen.outcomes.callKind('openai_compat')).toMatchObject({supported:true});
 });

 it('does not blame a media tool when Prime cannot store returned inline media',async()=>{
  const seen=await run('image',{image_b64:png.toString('base64'),error:''});
  expect(seen.view).toMatchObject({state:'returned',mediaErrorKind:'unreadable'});
  expect(seen.outcomes.last(capability)).toMatchObject({category:'ok',ok:1,failed:0});
 });

 it('keeps a no-media failure meaningful when the error field is empty',async()=>{
  const seen=await run('image',{error:''});
  expect(seen.view).toMatchObject({state:'returned',mediaErrorKind:'no_media'});
  expect(seen.outcomes.last(capability)).toMatchObject({category:'refused',ok:0,failed:1});
  expect(seen.outcomes.last(capability)?.reason).not.toBe('');
 });

 it('classifies a non-empty error without stored media as the reported failure',async()=>{
  const seen=await run('other',{error:'HTTP 402 payment required'});
  expect(seen.view).toMatchObject({state:'returned',result:{error:'HTTP 402 payment required'}});
  expect(seen.outcomes.last(capability)).toMatchObject({category:'billing',ok:0,failed:1});
  expect(seen.outcomes.last(capability)?.reason).toContain('HTTP 402 payment required');
 });
});
