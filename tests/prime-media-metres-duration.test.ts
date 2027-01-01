import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

const TOGETHER_VIDEO='echo.llm.together.openai-sora-2';

describe('distances in metres in a media brief',()=>{
 it.each([
  'a video of a 3 m tall robot',
  'a video of a 3m tall robot',
  'a video of a 3-m-tall robot',
  'a video of a 2.5 m tall robot',
  'A VIDEO OF A 3 M TALL ROBOT',
  'a drone shot 5 m above a river',
  'a diver 4 m below the surface',
  'a fox 6m away from the camera',
  'a fox 6 M Away',
 ])('reports no length for %s',brief=>{
  expect(classifyPrompt(brief).durationSeconds).toBeUndefined();
 });

 it.each([
  ['a 3 m tall robot walking for 8 seconds',8],
  ['a drone shot 5 m above a river, 2 minutes long',120],
  ['a 2.5-m-tall robot dancing for 1m 30s',90],
 ])('finds the real length after the distance in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it.each([
  ['a song of 2m 30s',150],
  ['3m of ambient music',180],
  ['a 3m deep house track',180],
  ['a 2m high-energy techno track',120],
  ['2 min of music',120],
  ['2 mins of music',120],
  ['1 minute of music',60],
  ['2 minutes of music',120],
  ['a ten second clip',10],
 ])('keeps the length in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it('leaves seconds out of the Together request when the brief only has a distance',()=>{
  const brief='a drone shot 5 m above a river';
  expect(buildArguments(TOGETHER_VIDEO,'video',brief,classifyPrompt(brief)).arguments)
   .toEqual({command:'call',prompt:brief});
 });

 it('sends the real length to Together with the unchanged brief',()=>{
  const brief='a 3 m tall robot walking for 8 seconds';
  expect(buildArguments(TOGETHER_VIDEO,'video',brief,classifyPrompt(brief)).arguments)
   .toEqual({command:'call',prompt:brief,seconds:'8'});
 });
});
