import {describe,expect,it} from 'vitest';
import {MediaCollector,defaultMediaConfig,type Json} from '../src/prime/media-collect.js';
import {MediaJobs} from '../src/prime/media-jobs.js';

const requestId='abcdef12-3456-7890-abcd-ef1234567890';

function jobs(answer:Json){
 const config=defaultMediaConfig();
 return new MediaJobs({
  invoke:async()=>({ok:true as const,body:answer}),
  describe:()=>({kind:'other' as const,provider:'fixture',label:'Fixture'}),
  config,collector:new MediaCollector({config}),owner:'owner',
 });
}

describe('MediaJobs named secret redaction',()=>{
 it('redacts non-empty named secrets recursively and keeps execute/status equal',async()=>{
  const hidden='value-'+ 'x'.repeat(8);
  const answer={
   password:hidden,
   client_secret:hidden,
   access_token:hidden,
   'access-token':hidden,
   apikey:hidden,
   api_key:hidden,
   'api-key':hidden,
   Authorization:hidden,
   nested:[{password:hidden},[{'access_token':hidden}]],
   empty:'',nullable:null,enabled:false,count:7,
   secretary:'ordinary',password_hint:'ordinary',
   object_secret:{password:hidden,keep:'ordinary'},
   ordinary:'password: '+hidden,
  } as Json;
  const job=jobs(answer);

  const executed=await job.execute(requestId,'echo.fixture.answer',{});
  const status=job.status(requestId);

  expect(executed.state).toBe('returned');
  expect(status).toEqual(executed);
  expect(executed.result).toEqual({
   password:'[REDACTED]',
   client_secret:'[REDACTED]',
   access_token:'[REDACTED]',
   'access-token':'[REDACTED]',
   apikey:'[REDACTED]',
   api_key:'[REDACTED]',
   'api-key':'[REDACTED]',
   Authorization:'[REDACTED]',
   nested:[{password:'[REDACTED]'},[{access_token:'[REDACTED]'}]],
   empty:'',nullable:null,enabled:false,count:7,
   secretary:'ordinary',password_hint:'ordinary',
   object_secret:{password:'[REDACTED]',keep:'ordinary'},
   ordinary:'password: [REDACTED]',
  });
 });
});
