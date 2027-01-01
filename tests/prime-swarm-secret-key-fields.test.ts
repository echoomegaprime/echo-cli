import {afterEach,describe,expect,it,vi} from 'vitest';
import {SwarmClient,sanitize} from '../src/prime/swarm.js';

// The global fetch is replaced. No real worker or model is called.
const RUN='a'.repeat(32);
const HIDDEN='plain text';
const MARKER='[REDACTED]';
afterEach(()=>{vi.restoreAllMocks();});

async function statusResult(result:unknown):Promise<unknown>{
 const reply={run_id:RUN,phase:'done',done:true,result};
 vi.spyOn(globalThis,'fetch').mockImplementation(async()=>new Response(JSON.stringify(reply)));
 const status=await new SwarmClient().status(RUN);
 expect(status).toMatchObject({runId:RUN,phase:'done',done:true});
 return status.result;
}

describe.each([
 {name:'sanitize',shown:async(value:unknown):Promise<unknown>=>sanitize(value)},
 {name:'SwarmClient.status',shown:statusResult},
])('$name with secret key and secret access key fields',({shown})=>{
 it.each([
  'secret_key','secret-key','secretKey','secretkey','SecretKey','SECRET_KEY',
  'secret_access_key','secret-access-key','secretAccessKey','SecretAccessKey',
  'secretaccesskey','SECRET_ACCESS_KEY',
  'aws_secret_access_key','AWS_SECRET_ACCESS_KEY','awsSecretAccessKey',
  'django_secret_key','X-Secret-Key',
 ])('hides the text in %s and keeps its name',async name=>{
  expect(await shown({[name]:HIDDEN,answer:'fused'})).toEqual({[name]:MARKER,answer:'fused'});
 });

 it('hides them in nested objects, in lists and in objects under such a name',async()=>{
  expect(await shown({
   storage:{login:{aws_secret_access_key:HIDDEN,host:'local'}},
   items:[{secret_key:HIDDEN},[{SecretAccessKey:HIDDEN,label:'second'}]],
   secretKey:{note:'kept',secret_key:HIDDEN},
  })).toEqual({
   storage:{login:{aws_secret_access_key:MARKER,host:'local'}},
   items:[{secret_key:MARKER},[{SecretAccessKey:MARKER,label:'second'}]],
   secretKey:{note:'kept',secret_key:MARKER},
  });
 });

 it.each(['secret_key','secretAccessKey','aws_secret_access_key'])(
  'keeps empty text, other types and objects under %s',async name=>{
   const value=['',0,42,true,false,null,{type:'string'}].map(item=>({[name]:item}));
   expect(await shown(value)).toEqual(value);
  });

 it('keeps fields that only begin with such a name, and ordinary fields',async()=>{
  const value={
   secret_key_id:'key 7',secret_key_path:'conf/app',secret_access_key_id:'key 8',
   secretAccessKeyId:'key 9',public_key:'shared',key:'ordinary',
  };
  expect(await shown(value)).toEqual(value);
 });

 it.each([
  'password','passphrase','client_secret','authorization','api_key','private_key',
  'access_token','refresh_token',
 ])('still hides the text in %s',async name=>{
  expect(await shown({[name]:HIDDEN})).toEqual({[name]:MARKER});
 });
});
