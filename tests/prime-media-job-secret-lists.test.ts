import {describe,expect,it} from 'vitest';
import {MediaCollector,defaultMediaConfig,type Json} from '../src/prime/media-collect.js';
import {MediaJobs} from '../src/prime/media-jobs.js';

const requestId='0a1b2c3d-1234-5678-9abc-def012345678';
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

describe('MediaJobs lists under credential names',()=>{
 it.each([
  'password','passphrase','client_secret','Authorization','api_key','private_key',
  'access_token','refresh_token',
 ])('hides every text in a list under %s',async name=>{
  expect(await shown({[name]:[hidden,'second '+hidden],label:'ordinary'}))
   .toEqual({[name]:[marker,marker],label:'ordinary'});
 });

 it('hides texts in nested lists and below other fields',async()=>{
  expect(await shown({
   password:[[hidden,[hidden]],hidden],
   response:{headers:{Authorization:[hidden],Accept:['text/plain']}},
  })).toEqual({
   password:[[marker,[marker]],marker],
   response:{headers:{Authorization:[marker],Accept:['text/plain']}},
  });
 });

 it('keeps length, order, empty texts, null, numbers and booleans',async()=>{
  expect(await shown({api_key:['',hidden,null,7,0,true,false,[],hidden]}))
   .toEqual({api_key:['',marker,null,7,0,true,false,[],marker]});
 });

 it('treats an object in such a list by its own field names',async()=>{
  expect(await shown({password:[{password:hidden,label:'ordinary',tags:['first']},hidden]}))
   .toEqual({password:[{password:marker,label:'ordinary',tags:['first']},marker]});
 });

 it('keeps lists under ordinary and similar names',async()=>{
  const answer={items:['first',['second']],password_hint:['four words'],secretary:['ordinary']};
  expect(await shown(answer)).toEqual(answer);
 });

 it('still hides a single text under a credential name',async()=>{
  expect(await shown({password:hidden})).toEqual({password:marker});
 });
});
