import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

const TOGETHER_VIDEO='echo.llm.together.openai-sora-2';

describe('heights and widths in metres in a media brief',()=>{
 it.each([
  'a video of a 3 m high wave',
  'a video of a 3m high wall',
  'a video of a 3-m-high wall',
  'a video of a 2.5 m wide table',
  'a video of a 4 m wide river',
  'a video of a 4-m-wide river',
  'a video of a wave 3 m high',
  'a video of a river, 4 m wide.',
  'A VIDEO OF A 3 M HIGH WAVE',
  'a video of a 3 m tall robot',
  'a drone shot 5 m above a river',
  'a diver 4 m below the surface',
  'a fox 6m away from the camera',
 ])('reports no length for %s',brief=>{
  expect(classifyPrompt(brief).durationSeconds).toBeUndefined();
 });

 it.each([
  ['a video of a 3 m high wave, 8 seconds long',8],
  ['a drone shot over a 4 m wide river, 2 minutes long',120],
  ['a video of a 3 m high and 4 m wide wall for 1m 30s',90],
 ])('finds the real length after the size in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it.each([
  ['a 2m high-energy techno track',120],
  ['a 3m high energy techno track',180],
  ['a 3m high quality video',180],
  ['A 3M HIGH QUALITY VIDEO',180],
  ['a 2m high definition video',120],
  ['a 2m high speed chase video',120],
  ['a 2m wide-angle timelapse video',120],
  ['a 2m wide angle timelapse video',120],
  ['a 3m deep house track',180],
  ['a song of 2m 30s',150],
  ['2 minutes of music',120],
 ])('keeps the length in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it('leaves seconds out of the Together request when the brief only has a height',()=>{
  const brief='a video of a 3 m high wave';
  expect(buildArguments(TOGETHER_VIDEO,'video',brief,classifyPrompt(brief)).arguments)
   .toEqual({command:'call',prompt:brief});
 });

 it('sends the real length to Together with the unchanged brief',()=>{
  const brief='a video of a 3 m high wave, 8 seconds long';
  expect(buildArguments(TOGETHER_VIDEO,'video',brief,classifyPrompt(brief)).arguments)
   .toEqual({command:'call',prompt:brief,seconds:'8'});
 });
});
