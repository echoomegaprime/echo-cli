import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

describe('music decades are not durations',()=>{
 const genres=['synthwave','rock','pop','disco','funk','hip hop','hip-hop'];

 it.each(genres)('does not read 80s %s as a length',genre=>{
  const brief=`an 80s ${genre} track`;
  const classification=classifyPrompt(brief);
  expect(classification.kind).toBe('music');
  expect(classification.durationSeconds).toBeUndefined();
  expect(buildArguments('echo.elevenlabs.music_generation.generate','music',brief,classification).arguments)
   .toEqual({prompt:brief});
 });

 it.each([70,80,90])('does not read %ss as a length before a genre',amount=>{
  expect(classifyPrompt(`${amount}s rock music`).durationSeconds).toBeUndefined();
 });

 it.each([
  ['an 80s synthwave track, 45 seconds long',45],
  ['a 30 second 80s synthwave track',30],
  ['a 2 minute 90s hip hop beat',120],
 ])('keeps a real length in %s', (brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it.each([
  ['a 90s clip of a fox',90],
  ['a 30s clip of a fox',30],
  ['an 80 second synthwave track',80],
  ['a song of 2m 30s',150],
  ['2 minutes 30 seconds of music',150],
 ])('keeps non-decade duration syntax in %s', (brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });
});
