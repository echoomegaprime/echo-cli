import {describe,expect,it} from 'vitest';
import {MediaOutcomes} from '../src/prime/media-outcomes.js';

const billingCap='echo.provider.billing';
const siblingCap='echo.provider.sibling';
const provider='provider';

function outcomes(){
 let now=1_000_000;
 const value=new MediaOutcomes({now:()=>now,failureTtlMs:1_000});
 return {value,advance:(ms:number)=>{now+=ms;}};
}

describe('provider billing demotion',()=>{
 it.each([
  ['before',true],
  ['after',false],
 ])('overrides a higher-weight own failure when billing happened %s',(_,ownFailureFirst)=>{
  const {value}=outcomes();
  if(ownFailureFirst)value.record({cap:siblingCap,provider,state:'blocked',detail:'provider temporarily unavailable'});
  value.record({cap:billingCap,provider,state:'blocked',detail:'HTTP 402: payment required'});
  if(!ownFailureFirst)value.record({cap:siblingCap,provider,state:'blocked',detail:'provider temporarily unavailable'});
  const result=value.demotion(siblingCap,provider);
  expect(result).toMatchObject({weight:0.2,category:'billing',own:false});
 });

 it('keeps own billing, sign-in, and unsupported failures',()=>{
  for(const [detail,category,weight] of [
   ['HTTP 402: payment required','billing',0.2],
   ['sign-in expired','auth',0.2],
   ["unsupported call_kind 'image_generation'",'unsupported',0.1],
  ] as const){
   const {value}=outcomes();
   value.record({cap:billingCap,provider,state:'blocked',detail:'HTTP 402: payment required'});
   value.record({cap:siblingCap,provider,state:'blocked',detail});
   expect(value.demotion(siblingCap,provider)).toMatchObject({weight,category,own:true});
  }
 });

 it('does not demote a tool that succeeded after billing',()=>{
  const {value}=outcomes();
  value.record({cap:billingCap,provider,state:'blocked',detail:'HTTP 402: payment required'});
  value.record({cap:siblingCap,provider,state:'returned'});
  expect(value.demotion(siblingCap,provider)).toBeUndefined();
 });

 it('ignores billing from another provider or outside the failure window',()=>{
  const {value,advance}=outcomes();
  value.record({cap:billingCap,provider:'other-provider',state:'blocked',detail:'HTTP 402: payment required'});
  value.record({cap:siblingCap,provider,state:'blocked',detail:'provider temporarily unavailable'});
  expect(value.demotion(siblingCap,provider)).toMatchObject({weight:0.7,category:'transient',own:true});

  const expired=outcomes();
  expired.value.record({cap:billingCap,provider,state:'blocked',detail:'HTTP 402: payment required'});
  expired.advance(1_001);
  expired.value.record({cap:siblingCap,provider,state:'blocked',detail:'provider temporarily unavailable'});
  expect(expired.value.demotion(siblingCap,provider)).toMatchObject({weight:0.7,category:'transient',own:true});
 });
});
