import {describe,expect,it} from 'vitest';
import {MediaOutcomes,classifyOutcome} from '../src/prime/media-outcomes.js';

const cap='echo.provider.image';
const siblingCap='echo.provider.sibling';
const provider='provider';

describe('an account with no money left',()=>{
 describe.each([
  'billing hard limit has been reached',
  'credit balance is too low',
  'insufficient credit',
  'exhausted balance',
  'insufficient_quota',
 ])('%s',phrase=>{
  it.each(['','HTTP 400: ','HTTP 401: ','HTTP 403: ','HTTP 429: '])(
   'is a billing refusal after "%s" in any letter case',status=>{
    const capitalised=phrase[0].toUpperCase()+phrase.slice(1);
    for(const text of [phrase,phrase.toUpperCase(),capitalised]){
     expect(classifyOutcome('blocked',status+text)).toEqual({category:'billing'});
    }
   });

  it.each(['','HTTP 403 Forbidden: ','HTTP 429: '])(
   'demotes only the tools of the same provider after "%s"',status=>{
    const value=new MediaOutcomes({now:()=>1_000_000});
    value.record({cap,provider,state:'blocked',detail:status+phrase});
    expect(value.demotion(siblingCap,provider))
     .toMatchObject({weight:0.2,category:'billing',own:false});
    expect(value.demotion('echo.other.image','other-provider')).toBeUndefined();
   });

  it.each(['returned','submitted','ok'])('does not turn the state %s into a failure',state=>{
   expect(classifyOutcome(state,'HTTP 403: '+phrase)).toEqual({category:'ok'});
  });

  it('does not hide an unsupported call kind',()=>{
   expect(classifyOutcome('blocked',"unsupported call_kind 'image_generation': "+phrase))
    .toEqual({category:'unsupported',callKind:'image_generation'});
  });
 });

 it.each([
  ['HTTP 402','billing'],
  ['error 402: add a payment method','billing'],
  ['Insufficient credits','billing'],
  ['insufficient funds','billing'],
  ['insufficient balance','billing'],
  ['This account never purchased credits','billing'],
  ['payment required','billing'],
  ['HTTP 429: You exceeded your current quota','billing'],
  ['out of credits','billing'],
  ['billing is not enabled','billing'],
  ['billing disabled','billing'],
  ['quota exhausted','billing'],
  ['HTTP 401 Unauthorized','auth'],
  ['HTTP 403 Forbidden','auth'],
  ['HTTP 429: rate limit reached, try again later','transient'],
  ['HTTP 400: prompt contains forbidden words','refused'],
  ['HTTP 400: the white balance is too low','refused'],
 ])('keeps "%s" as %s',(detail,category)=>{
  expect(classifyOutcome('blocked',detail)).toEqual({category});
 });
});
