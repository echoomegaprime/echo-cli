import {describe, expect, it} from 'vitest';
import {classifyPrompt} from '../src/prime/media.js';

describe('music the brief excludes',()=>{
 it.each([
  ['A photo of a quiet forest, no background music','image'],
  ['A photo of a mountain lake, no orchestral music','image'],
  ['A photo of a mountain lake, no jazz music','image'],
  ['A photo of a mountain lake, not background music','image'],
  ['A photo of a quiet forest, NO BACKGROUND MUSIC','image'],
  ['A photo of a quiet forest without any background music','image'],
  ['A photo of a quiet forest, no loud background music','image'],
  ['A fox in the snow, no loud music','image'],
  ['A video of a city at night without background music','video'],
  ['A video of a city at night, no background music','video'],
  ['A video of a city at night Without Any Background Music','video'],
  ['a quiet forest photo, no music, no voice','image'],
 ])('does not decide the kind in %s',(brief,kind)=>{
  expect(classifyPrompt(brief).kind).toBe(kind);
 });

 it('leaves the hint of the caller in charge',()=>{
  const brief='A photo of a quiet forest, no background music';
  expect(classifyPrompt(brief,{hint:'music'}).kind).toBe('music');
 });
});

describe('music the brief asks for',()=>{
 it.each([
  'Background music for a podcast',
  'Epic orchestral music, no vocals',
  'No vocals, background music for a podcast',
  'No vocals background music for a podcast',
  'No lyrics background music for a podcast',
  'Calm, not loud background music',
 ])('still gives music in %s',brief=>{
  expect(classifyPrompt(brief).kind).toBe('music');
 });
});
