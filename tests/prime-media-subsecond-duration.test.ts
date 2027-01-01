import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

describe('subsecond media durations',()=>{
 it.each([
  ['a 0.5 second click sound effect',0.5],
  ['a 0.75 seconds click sound effect',0.75],
  ['a 0.9 sec click sound effect',0.9],
  ['a .5 second click sound effect',0.5],
  ['a .8 seconds click sound effect',0.8],
  ['a .5 minutes of rain',30],
 ])('reads %s as %s seconds',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it('keeps the first subsecond length when another length follows',()=>{
  expect(classifyPrompt('a 0.5 second click, then a 10 second rumble').durationSeconds).toBe(0.5);
 });

 it('builds a subsecond ElevenLabs sound-effect duration',()=>{
  const brief='a 0.9 second click sound effect';
  expect(buildArguments('echo.elevenlabs.sound_generation.sound_generation','sfx',brief,classifyPrompt(brief)).arguments)
   .toEqual({text:brief,duration_seconds:0.9});
 });

 it('keeps punctuation before a whole-number duration',()=>{
  expect(classifyPrompt('Wait...5 seconds of rain').durationSeconds).toBe(5);
 });

 it.each([
  '0 seconds of silence',
  '10.5 minutes of music',
  'a click sound effect',
 ])('does not report a duration for %s',brief=>{
  expect(classifyPrompt(brief).durationSeconds).toBeUndefined();
 });
});
