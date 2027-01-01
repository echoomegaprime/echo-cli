import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

describe('decades that describe a style are not durations',()=>{
 it.each([
  'an 80s-style pop song',
  'an 80s style pop song',
  'a 90s-inspired dance song',
  'a 90s inspired dance song',
  'a 70s-style funk track',
  'An 80S-Style Pop Song',
  'a 90s techno track',
  'an 80s jazz track',
  'an 80s metal track',
  'a 90s rap track',
  'a 90s grunge track',
  'a pop song in the style of the 70s',
  'a pop song in the style of the 80s',
  'a pop song in the style of the late 90s.',
  'a pop song with hits from the 80s and 90s',
  'a skateboard video set in the 80s and 90s',
  'a skateboard video set in the 70s and 80s.',
  'a pop song from the late 80s and early 90s',
  'a pop song from the 80s and the 90s',
 ])('does not read a length in %s',brief=>{
  expect(classifyPrompt(brief).durationSeconds).toBeUndefined();
 });

 it.each([
  ['a 2 minute 80s-style pop song',120],
  ['a 2 minute 80s style pop song',120],
  ['a 2-minute 90s-inspired dance song',120],
  ['a 2 minute 90s techno track',120],
  ['a 2m 30s 80s-style pop song',150],
  ['an 80s-style pop song, 45 seconds long',45],
  ['a 30 second 80s-style pop song',30],
  ['a pop song in the style of the 80s, 45 seconds long',45],
  ['a pop song with hits from the 80s and 90s, 45 seconds long',45],
  ['a 2 minute pop song with hits from the 80s and 90s',120],
 ])('keeps only the real length in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it.each([
  ['an 80s-style pop song',{}],
  ['a 2 minute 80s-style pop song',{music_length_ms:120000}],
 ])('sends the right music arguments for %s',(brief,length)=>{
  const id='echo.elevenlabs.music_generation.generate';
  expect(buildArguments(id,'music',brief,classifyPrompt(brief)).arguments)
   .toEqual({prompt:brief,...length});
 });

 it.each([
  ['a 90s clip of a fox',90],
  ['a 30s clip of a fox',30],
  ['an 80 second synthwave track',80],
  ['a song of 2m 30s',150],
  ['2 minutes 30 seconds of music',150],
  ['a 2m 30s techno track',150],
 ])('keeps the existing length form in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it('still reads no length in an 80s rock track',()=>{
  expect(classifyPrompt('an 80s rock track').durationSeconds).toBeUndefined();
 });
});
