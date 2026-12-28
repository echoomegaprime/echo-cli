import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

describe('media distances in metres',()=>{
 it.each([
  '3 m tall',
  '3m tall',
  '3-m-tall',
  '2.5 m tall',
  '5 m above a river',
  '4 m below the bridge',
  '6 m away from the camera',
  '3 M TALL',
 ])('does not treat %s as a duration',brief=>{
  expect(classifyPrompt(brief).durationSeconds).toBeUndefined();
 });

 it('keeps a real length after a distance in metres',()=>{
  const brief='a 3 m tall robot walking for 8 seconds';
  expect(classifyPrompt(brief).durationSeconds).toBe(8);
 });

 it('omits Together seconds for a distance-only brief and keeps the prompt unchanged',()=>{
  const brief='a drone shot 5 m above a river';
  expect(buildArguments('echo.llm.together.openai-sora-2','video',brief,classifyPrompt(brief)).arguments)
   .toEqual({command:'call',prompt:brief});
 });

 it.each([
  ['a song of 2m 30s',150],
  ['3m of ambient music',180],
  ['a 3m deep house track',180],
  ['a 2m high-energy techno track',120],
  ['2 minutes of music',120],
  ['a ten second clip',10],
 ])('still reads %s as %s seconds', (brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });
});
