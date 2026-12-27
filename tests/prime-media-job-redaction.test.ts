import {describe,expect,it} from 'vitest';
import {MediaCollector,defaultMediaConfig,type Json} from '../src/prime/media-collect.js';
import {MediaJobs} from '../src/prime/media-jobs.js';

const requestId='12345678-1234-1234-1234-123456789abc';

function jobs(answer:Json){
 const config=defaultMediaConfig();
 return new MediaJobs({
  invoke:async()=>({ok:true as const,body:answer}),
  describe:()=>({kind:'other' as const,provider:'fixture',label:'Fixture'}),
  config,collector:new MediaCollector({config}),owner:'owner',
 });
}

describe('MediaJobs result redaction',()=>{
 it('redacts execute and status views without changing the answer structure',async()=>{
  const githubToken='ghp_'+'a'.repeat(20);
  const answer={
   text:'The password: "plain-value" and password: unquoted-value stay private.',
   number:42,
   nested:[true,null,{list:['password:',githubToken],value:githubToken}],
   [githubToken]:'field value',
  } as Json;
  const job=jobs(answer);

  const executed=await job.execute(requestId,'echo.fixture.answer',{});
  const status=job.status(requestId);

  expect(executed.state).toBe('returned');
  expect(status?.state).toBe('returned');
  expect(executed.result).toEqual({
   text:'The password: "[REDACTED]" and password: [REDACTED] stay private.',
   number:42,
   nested:[true,null,{list:['password:','[REDACTED]'],value:'[REDACTED]'}],
   '[REDACTED]':'field value',
  });
  expect(status?.result).toEqual(executed.result);
  expect(JSON.stringify(executed)).not.toContain('plain-value');
  expect(JSON.stringify(status)).not.toContain('plain-value');
 });
});
