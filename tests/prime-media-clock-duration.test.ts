import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

describe('media durations in clock form',()=>{
 it.each([
  ['a 2:05 minute song',125],
  ['3:10 minutes of music',190],
  ['a 1:30 minute song',90],
  ['a 0:45 minute jingle',45],
  ['3:00 minutes of music',180],
  ['10:00 minutes of music',600],
  ['a 2:05-minute song',125],
  ['a 1:30 min song',90],
  ['a song of 1:30 mins',90],
  ['A 2:05 MINUTE SONG',125],
 ])('adds the minutes and seconds in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it.each([
  '10:05 minutes of music',
  '1000:05 minutes of music',
  '0:00 minutes of music',
 ])('reports no length for %s',brief=>{
  expect(classifyPrompt(brief).durationSeconds).toBeUndefined();
 });

 it.each([
  ['2 minutes of music',120],
  ['1.5 minutes of music',90],
  ['2 minutes 30 seconds of music',150],
  ['a song of 2m 30s',150],
  ['a ten second clip',10],
  ['a sunrise at 7:30, with a 2 minute song',120],
  ['wake me at 7:30 with a 2 minute song',120],
 ])('keeps the length in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it('keeps the ratio and the length of a 16:9 video apart',()=>{
  expect(classifyPrompt('a 16:9 video of 10 seconds'))
   .toMatchObject({aspect:'16:9',durationSeconds:10});
 });

 it('sends the clock length to ElevenLabs music with the unchanged brief',()=>{
  const brief='a 2:05 minute song',id='echo.elevenlabs.music_generation.generate';
  expect(buildArguments(id,'music',brief,classifyPrompt(brief)).arguments)
   .toEqual({prompt:brief,music_length_ms:125000});
 });
});
