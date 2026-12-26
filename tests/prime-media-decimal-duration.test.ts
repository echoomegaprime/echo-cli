import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

describe('decimal media durations',()=>{
 it.each([
  ['1.5 minutes of music',90],
  ['0.5 minutes of music',30],
  ['2.5 seconds of sound',2.5],
  ['12.25 seconds of sound',12.25],
 ])('parses %s as %s seconds',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it('does not read a decimal aperture as a duration and still finds a later length',()=>{
  expect(classifyPrompt('an image at aperture f/2.8, with 45 seconds of music').durationSeconds).toBe(45);
 });

 it('omits decimal lengths above the maximum',()=>{
  expect(classifyPrompt('10.5 minutes of music').durationSeconds).toBeUndefined();
 });

 it('builds fractional ElevenLabs durations without losing precision',()=>{
  expect(buildArguments('echo.elevenlabs.music_generation.generate','music','music',{styles:[],durationSeconds:90}).arguments)
   .toEqual({prompt:'music',music_length_ms:90000});
  expect(buildArguments('echo.elevenlabs.sound_generation.sound_generation','sfx','sound',{styles:[],durationSeconds:2.5}).arguments)
   .toEqual({text:'sound',duration_seconds:2.5});
 });
});
