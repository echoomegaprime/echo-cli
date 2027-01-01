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
])('$name with lists under credential names',({shown})=>{
 it.each([
  'password','passphrase','client_secret','Authorization','api_key','private_key',
  'secret_key','access_token','refresh_token',
 ])('hides every text in a list under %s',async name=>{
  expect(await shown({[name]:[HIDDEN,'second '+HIDDEN],answer:'fused'}))
   .toEqual({[name]:[MARKER,MARKER],answer:'fused'});
 });

 it('hides texts in nested lists and below other fields',async()=>{
  expect(await shown({
   password:[[HIDDEN,[HIDDEN]],HIDDEN],
   steps:[{headers:{Authorization:[HIDDEN],Accept:['text/plain']}}],
  })).toEqual({
   password:[[MARKER,[MARKER]],MARKER],
   steps:[{headers:{Authorization:[MARKER],Accept:['text/plain']}}],
  });
 });

 it('keeps order, empty texts, null, numbers, booleans and empty lists',async()=>{
  expect(await shown({api_key:['',HIDDEN,null,7,0,true,false,[],HIDDEN]}))
   .toEqual({api_key:['',MARKER,null,7,0,true,false,[],MARKER]});
 });

 it('treats an object in such a list by its own field names',async()=>{
  expect(await shown({
   password:[{password:HIDDEN,api_key:[HIDDEN],label:'ordinary',tags:['first',['second']]},HIDDEN],
  })).toEqual({
   password:[{password:MARKER,api_key:[MARKER],label:'ordinary',tags:['first',['second']]},MARKER],
  });
 });

 it('keeps lists under ordinary and similar names',async()=>{
  const value={items:['first',['second']],password_hint:['four words'],secretary:['ordinary']};
  expect(await shown(value)).toEqual(value);
 });

 it('still hides a single text and treats an object by its own field names',async()=>{
  expect(await shown({password:HIDDEN,secret_key:{note:'kept',tags:['kept'],password:HIDDEN}}))
   .toEqual({password:MARKER,secret_key:{note:'kept',tags:['kept'],password:MARKER}});
 });

 it('still cuts lists to 500 entries and ordinary text to 50000 characters',async()=>{
  expect(await shown({
   password:Array(501).fill(HIDDEN),items:Array(501).fill('item'),log:'x'.repeat(50001),
  })).toEqual({
   password:Array(500).fill(MARKER),items:Array(500).fill('item'),log:'x'.repeat(50000)+'…',
  });
 });
});
