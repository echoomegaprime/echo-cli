import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

describe('compound media durations',()=>{
 it.each([
  ['a twenty-five second video',25],
  ['thirty five seconds of music',35],
  ['a Seventy-Two second clip',72],
  ['ninety-nine seconds of rain sounds',99],
 ])('reads the whole spoken number in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it.each([
  ['2 minutes 30 seconds of music',150],
  ['one minute and thirty seconds of music',90],
  ['a 2-minute-30-second video',150],
  ['a song of 2m 30s',150],
  ['one minute twelve seconds of music',72],
  ['two minutes forty-five seconds of music',165],
  ['9 minutes 60 seconds of music',600],
 ])('adds the minutes and seconds in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it.each([
  '10 minutes 30 seconds of music',
  'eleven minutes thirty seconds of music',
  'twenty-five minutes of music',
  'a song about the sea',
 ])('reports no length for %s',brief=>{
  expect(classifyPrompt(brief).durationSeconds).toBeUndefined();
 });

 it.each([
  ['a ten second clip',10],
  ['forty-five seconds of music',45],
  ['2 minutes of music',120],
  ['1.5 minutes of music',90],
 ])('keeps the single length in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it.each([
  ['a 10 second clip, then a 5 second clip',10],
  ['a 2 minute song and a 30 second clip',120],
 ])('uses only the first of the separate lengths in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it('sends the combined length to ElevenLabs music with the unchanged brief',()=>{
  const brief='a song of 2 minutes 30 seconds',id='echo.elevenlabs.music_generation.generate';
  expect(buildArguments(id,'music',brief,classifyPrompt(brief)).arguments)
   .toEqual({prompt:brief,music_length_ms:150000});
 });
});
