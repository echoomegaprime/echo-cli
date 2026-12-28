import {describe,expect,it} from 'vitest';
import {MediaCollector,defaultMediaConfig,type Json} from '../src/prime/media-collect.js';
import {MediaJobs} from '../src/prime/media-jobs.js';

const requestId='fedcba98-7654-3210-fedc-ba9876543210';
const hidden='fixture-'+'v'.repeat(8);
const marker='[REDACTED]';

async function shown(answer:Json){
 const config=defaultMediaConfig();
 const jobs=new MediaJobs({
  invoke:async()=>({ok:true as const,body:answer}),
  describe:()=>({kind:'other' as const,provider:'fixture',label:'Fixture'}),
  config,collector:new MediaCollector({config}),owner:'owner',
 });
 const executed=await jobs.execute(requestId,'echo.fixture.answer',{});
 expect(executed.state).toBe('returned');
 expect(jobs.status(requestId)).toEqual(executed);
 return executed.result;
}

describe('MediaJobs refresh token, passphrase and private key fields',()=>{
 it.each([
  'refresh_token','refresh-token','refreshToken','REFRESH_TOKEN','google_refresh_token',
  'passphrase','PASSPHRASE','key_passphrase','key-passphrase','keyPassphrase',
  'private_key','private-key','privateKey','PRIVATE_KEY','ssh_private_key',
 ])('hides the text in %s',async name=>{
  expect(await shown({[name]:hidden,label:'ordinary'})).toEqual({[name]:marker,label:'ordinary'});
 });

 it('hides them inside nested objects and lists',async()=>{
  expect(await shown({
   login:{refresh_token:hidden,host:'local'},
   items:[{key_passphrase:hidden},[{privateKey:hidden,label:'second'}]],
  })).toEqual({
   login:{refresh_token:marker,host:'local'},
   items:[{key_passphrase:marker},[{privateKey:marker,label:'second'}]],
  });
 });

 it.each(['password','client_secret','access_token','api_key','Authorization'])(
  'still hides the text in %s',async name=>{
   expect(await shown({[name]:hidden})).toEqual({[name]:marker});
  });

 it('keeps empty texts, null, numbers and booleans',async()=>{
  const answer={
   refresh_token:'',passphrase:null,private_key:7,refreshToken:false,
   rows:[{passphrase:'',privateKey:true,'refresh-token':0}],
  };
  expect(await shown(answer)).toEqual(answer);
 });

 it('keeps fields whose name ends differently',async()=>{
  const answer={
   passphrase_hint:'four words',private_key_id:'first',refresh_token_expires_in:'one hour',
  };
  expect(await shown(answer)).toEqual(answer);
 });
});
