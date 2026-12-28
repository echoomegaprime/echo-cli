import {describe,expect,it} from 'vitest';
import {MediaOutcomes} from '../src/prime/media-outcomes.js';

const toolCap='echo.provider.tool';
const siblingCap='echo.provider.sibling';
const provider='provider';
const refusal={state:'blocked',detail:'HTTP 402: payment required'};

function outcomes(){
 let now=1_000_000;
 const value=new MediaOutcomes({now:()=>now,failureTtlMs:1_000});
 return {value,advance:(ms:number)=>{now+=ms;}};
}

describe('provider billing refusal after an older success',()=>{
 it.each([0,1,5_000])('demotes a tool that succeeded %i ms before the refusal',gap=>{
  const {value,advance}=outcomes();
  value.record({cap:toolCap,provider,state:'returned'});
  advance(gap);
  value.record({cap:siblingCap,provider,...refusal});
  const expected={weight:0.2,category:'billing',own:false};
  expect(value.demotion(toolCap,provider)).toMatchObject(expected);
  expect(value.demotion(toolCap,provider)?.reason).toContain('provider.sibling');
  advance(999);
  expect(value.demotion(toolCap,provider)).toMatchObject(expected);
  advance(1);
  expect(value.demotion(toolCap,provider)).toBeUndefined();
 });

 it('clears the demotion when the tool succeeds again, until the next refusal',()=>{
  const {value,advance}=outcomes();
  value.record({cap:toolCap,provider,state:'returned'});
  advance(10);
  value.record({cap:siblingCap,provider,...refusal});
  advance(10);
  value.record({cap:toolCap,provider,state:'returned'});
  expect(value.demotion(toolCap,provider)).toBeUndefined();
  advance(10);
  value.record({cap:'echo.provider.third',provider,...refusal});
  expect(value.demotion(toolCap,provider)).toMatchObject({category:'billing',own:false});
 });

 it('keeps a succeeded tool when its own provider has no billing refusal',()=>{
  const {value,advance}=outcomes();
  value.record({cap:toolCap,provider,state:'returned'});
  expect(value.demotion(toolCap,provider)).toBeUndefined();
  advance(10);
  value.record({cap:siblingCap,provider,state:'blocked',detail:'sign-in expired'});
  value.record({cap:'echo.other.tool',provider:'other-provider',...refusal});
  expect(value.demotion(toolCap,provider)).toBeUndefined();
 });
});
