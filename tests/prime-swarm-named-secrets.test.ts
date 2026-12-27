import {describe,expect,it} from 'vitest';
import {sanitize} from '../src/prime/swarm.js';

describe('sanitize with named secret fields',()=>{
 it.each([
  'password','secret','authorization','api_key','api-key','apikey',
  'access_token','access-token','accesstoken',
  'apiKey','accessToken','DB_PASSWORD','Authorization','client_secret',
 ])('redacts the whole text of a field called %s and keeps its name',name=>{
  expect(sanitize({[name]:'hunter2 and more'})).toEqual({[name]:'[REDACTED]'});
 });

 it('redacts named fields in nested objects and in objects inside arrays',()=>{
  const value={steps:[{login:{user:'ann',password:'hunter2'}},[{apiKey:'hunter2'}]]};

  expect(sanitize(value)).toEqual({
   steps:[{login:{user:'ann',password:'[REDACTED]'}},[{apiKey:'[REDACTED]'}]],
  });
 });

 it('leaves ordinary fields unchanged',()=>{
  const value={answer:'fused',password_hint:'name of the first pet',secretary:'ann'};

  expect(sanitize(value)).toEqual(value);
 });

 it('leaves numbers, booleans, null and empty text under a secret name unchanged',()=>{
  const value={password:42,secret:false,api_key:null,access_token:''};

  expect(sanitize(value)).toEqual(value);
 });

 it('still redacts secrets inside ordinary text and cuts long text',()=>{
  expect(sanitize({answer:'use password: hunter2 now',log:'x'.repeat(50001)})).toEqual({
   answer:'use password: [REDACTED] now',log:'x'.repeat(50000)+'…',
  });
 });
});
