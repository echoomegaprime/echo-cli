import {describe,expect,it} from 'vitest';
import {MediaOutcomes,classifyOutcome} from '../src/prime/media-outcomes.js';

const cap='echo.provider.voice';
const provider='provider';

describe('a refused language, voice, rate or file format',()=>{
 it.each([
  'HTTP 400: Unsupported language: xx',
  'HTTP 422: unsupported language code zz',
  'HTTP 400: language zz is unsupported',
  'HTTP 400: language zz for model voice-one is unsupported',
  "HTTP 400: Unsupported value 'zz' for language",
  'HTTP 400: unsupported voice nova-9',
  'HTTP 400: voice nova-9 is unsupported',
  'HTTP 400: unsupported voice for model voice-one',
  'HTTP 400: model voice-one: unsupported voice nova-9',
  'HTTP 400: unsupported sample rate 96000',
  'HTTP 400: unsupported audio sample_rate: 96000',
  'HTTP 400: Unsupported frame rate 120',
  'HTTP 400: Unsupported file format',
  '{"message":"Unsupported language: xx","code":"unsupported_language"}',
 ])('is a refusal of one request: %s',detail=>{
  expect(classifyOutcome('blocked',detail)).toEqual({category:'refused'});
  const value=new MediaOutcomes({now:()=>1_000_000});
  value.record({cap,provider,state:'blocked',detail});
  const demotion=value.demotion(cap,provider);
  expect(demotion).toMatchObject({category:'refused',weight:0.7,own:true});
  expect(demotion!.reason).not.toContain('the gate cannot run it');
 });

 it.each([
  'unsupported model voice-one',
  'unsupported language model model-one',
  'unsupported voice model model-one',
  'language en: unsupported model voice-one',
  'language en: model voice-one is unsupported',
  'model voice-one is unsupported',
  'model voice_one is unsupported',
  'language model model-one is unsupported',
  "unsupported value 'voice-one' for model",
  'unsupported value for model: voice-one',
  'unsupported voice cloning',
  'unsupported operation',
 ])('keeps a refused model or operation unsupported: %s',detail=>{
  expect(classifyOutcome('blocked',detail)).toEqual({category:'unsupported'});
 });

 it('still learns a refused speech call kind',()=>{
  expect(classifyOutcome('blocked',"unsupported call_kind 'speech_generation'"))
   .toEqual({category:'unsupported',callKind:'speech_generation'});
 });

 it.each([
  ['HTTP 501: unsupported language xx','unsupported'],
  ['HTTP 402: unsupported voice without credits','billing'],
  ['HTTP 401: unsupported language xx','auth'],
 ])('keeps the order of the categories for %s',(detail,category)=>{
  expect(classifyOutcome('blocked',detail).category).toBe(category);
 });

 it('keeps a successful run successful',()=>{
  expect(classifyOutcome('returned','unsupported language xx')).toEqual({category:'ok'});
 });
});
