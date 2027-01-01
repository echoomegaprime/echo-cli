import {describe,expect,it} from 'vitest';
import {MediaOutcomes,classifyOutcome} from '../src/prime/media-outcomes.js';

const cap='echo.provider.image';
const provider='provider';

function recorded(detail:string){
 const value=new MediaOutcomes({now:()=>1_000_000});
 value.record({cap,provider,state:'blocked',detail});
 return value;
}

describe('a prompt refused for forbidden words',()=>{
 it.each([
  'HTTP 400: prompt contains forbidden words',
  'HTTP 422: The prompt contains a forbidden term',
  'Forbidden content in prompt',
  'HTTP 400: forbidden word "x"',
  'HTTP 400: FORBIDDEN TERMS found',
  'HTTP 400: the prompt has a forbidden phrase.',
  'HTTP 400: Forbidden Phrases',
  '{"code":"forbidden_content"}',
 ])('is a refused request, not a sign-in failure: %s',detail=>{
  expect(classifyOutcome('blocked',detail)).toEqual({category:'refused'});
  const value=recorded(detail);
  const demotion=value.demotion(cap,provider);
  expect(demotion).toMatchObject({category:'refused',weight:0.7,own:true});
  expect(demotion!.reason).not.toContain('sign-in or permission refusal');
  expect(value.last(cap)).toMatchObject({category:'refused',failed:1,ok:0});
 });

 it.each([
  'HTTP 401: prompt contains forbidden words',
  'HTTP 403: prompt contains forbidden words',
  'Forbidden',
  '403 Forbidden',
  '403 Forbidden content',
  'HTTP/1.1 403 Forbidden\nContent-Type: text/html',
  'Forbidden Content-Type: text/html',
  'Forbidden: prompt contains forbidden words',
  'scope forbidden',
  'scope_forbidden',
  'Access to this model is forbidden',
  'Access is forbidden. Content was not returned',
  'forbidden wording',
  'sign-in expired, prompt contains forbidden words',
  'prompt contains forbidden words, invalid api key',
 ])('keeps a sign-in or permission refusal: %s',detail=>{
  expect(classifyOutcome('blocked',detail)).toEqual({category:'auth'});
  expect(recorded(detail).demotion(cap,provider))
   .toMatchObject({category:'auth',weight:0.2,own:true});
 });

 it.each([
  'unauthorized','unauthorised','invalid key','api key is missing','api key revoked',
  'failed to authenticate','OAuth session ended','not signed in','signin required',
  'token expired','Scope required: llm.invoke','permission denied','elevenlabs_key_unavailable',
 ])('still recognises the sign-in sign %s',detail=>{
  expect(classifyOutcome('blocked',detail)).toEqual({category:'auth'});
 });

 it('keeps billing refusals and successful states',()=>{
  const detail='prompt contains forbidden words';
  expect(classifyOutcome('blocked','HTTP 402: '+detail)).toEqual({category:'billing'});
  for(const state of ['returned','submitted','ok']){
   expect(classifyOutcome(state,detail)).toEqual({category:'ok'});
  }
 });
});
