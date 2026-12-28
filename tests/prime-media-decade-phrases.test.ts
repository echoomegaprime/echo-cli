import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

describe('decades named after their noun are not durations',()=>{
 it.each([
  'a skateboard video set in the 70s',
  'a skateboard video set in the 80s',
  'a skateboard video set in the 90s',
  'a skateboard video set in the 90s.',
  'a skateboard video set in the 90s, grainy and handheld',
  'a pop song that sounds like it came from the 80s',
  'a skateboard video set in the late 90s',
  'a skateboard video set in the mid 70s, on film',
  'a skateboard video set in the mid-90s',
  'a pop song from the early 80s',
  'A Pop Song From The Early 80S',
 ])('does not read a length in %s',brief=>{
  expect(classifyPrompt(brief).durationSeconds).toBeUndefined();
 });

 it.each([
  ['a skateboard video set in the 90s, 20 seconds long',20],
  ['a skateboard video set in the late 90s, 20 seconds long',20],
  ['a 15 second clip set in the 80s',15],
  ['a 2 minute song from the early 80s, with a slow intro',120],
 ])('keeps the real length in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it.each([
  'a pop song that sounds like it came from the 80s',
  'a dance song from the late 90s, with a slow intro',
 ])('sends no music length for %s',brief=>{
  const classification=classifyPrompt(brief,{hint:'music'});
  expect(buildArguments(
   'echo.elevenlabs.music_generation.generate','music',brief,classification,
  ).arguments).toEqual({prompt:brief});
 });

 it.each([
  ['a 90s clip of a fox',90],
  ['a 30s clip of a fox',30],
  ['an 80 second synthwave track',80],
  ['a song of 2m 30s',150],
 ])('keeps the existing length form in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it('still reads no length in a decade directly before a genre',()=>{
  expect(classifyPrompt('an 80s rock track').durationSeconds).toBeUndefined();
 });
});
