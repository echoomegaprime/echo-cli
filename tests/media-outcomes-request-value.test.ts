import {describe,expect,it} from 'vitest';
import {MediaOutcomes,classifyOutcome} from '../src/prime/media-outcomes.js';

const cap='echo.provider.image';
const provider='provider';

function recorded(detail:string){
 const value=new MediaOutcomes({now:()=>1_000_000});
 value.record({cap,provider,state:'blocked',detail});
 return value;
}

describe('a refused request value',()=>{
 it.each([
  'HTTP 400: Unsupported aspect ratio 21:9',
  'HTTP 422: unsupported image size 4096x4096',
  'HTTP 400: unsupported duration 45',
  'HTTP 400: Unsupported output format tiff',
  'HTTP 400: unsupported aspect_ratio: 21:9',
  "HTTP 400: Unsupported value '21:9' for aspect_ratio",
  'HTTP 400: unsupported 21:9 aspect ratio',
  'HTTP 400: aspect ratio 21:9 is unsupported',
  'HTTP 422: image_size 4096x4096 is unsupported by this model',
  'HTTP 400: duration 4.5 is unsupported.',
  '{"message":"Unsupported output format tiff","code":"unsupported_value"}',
 ])('does not mark the tool as one the gate cannot run: %s',detail=>{
  expect(classifyOutcome('blocked',detail).category).not.toBe('unsupported');
  const demotion=recorded(detail).demotion(cap,provider);
  expect(demotion).toMatchObject({own:true});
  expect(demotion!.category).not.toBe('unsupported');
  expect(demotion!.weight).toBeGreaterThanOrEqual(0.5);
  expect(demotion!.weight).toBeLessThanOrEqual(0.85);
  expect(demotion!.reason).not.toContain('the gate cannot run it');
 });

 it('still learns a refused call kind',()=>{
  const detail="unsupported call_kind 'image_generation'";
  expect(classifyOutcome('blocked',detail))
   .toEqual({category:'unsupported',callKind:'image_generation'});
  const value=recorded(detail);
  expect(value.demotion(cap,provider)).toMatchObject({weight:0.1,category:'unsupported',own:true});
  expect(value.callKind('image_generation')).toMatchObject({supported:false});
 });

 it.each([
  ['image generation is not implemented','unsupported'],
  ['HTTP 501','unsupported'],
  ['HTTP 501: unsupported duration 45','unsupported'],
  ['no handler for image size 512x512','unsupported'],
  ['unsupported operation','unsupported'],
  ['duration 45: unsupported model video-one','unsupported'],
  ['HTTP 402: unsupported image size without credits','billing'],
  ['HTTP 401: unsupported sign-in method','auth'],
  ['input_schema_validation_failed','schema'],
  ['provider temporarily unavailable','transient'],
 ])('keeps the category of %s',(detail,category)=>{
  expect(classifyOutcome('blocked',detail).category).toBe(category);
 });

 it('keeps a successful run successful',()=>{
  expect(classifyOutcome('returned','unsupported duration 45')).toEqual({category:'ok'});
 });
});
