import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

describe('media durations written as a fraction',()=>{
 it.each([
  ['a 1/2 second click sound effect',0.5],
  ['a 3/4 second click sound effect',0.75],
  ['a 3/4-second click sound effect',0.75],
  ['1/2 minute of rain',30],
  ['1 1/2 minutes of ambient music',90],
  ['a 2 1/2 second whoosh',2.5],
  ['Wait...1 1/2 minutes of rain',90],
  ['1 minute 1 1/2 seconds of rain',61.5],
  ['a 1 / 2 second click sound effect',0.5],
  ['1 1 / 2 minutes of rain',90],
 ])('reads the value of the fraction in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it.each([
  ['a waterfall video with a 1/50 s shutter, 8 seconds long',8],
  ['a waterfall video with a 1/2.5 s shutter, 8 seconds long',8],
  ['a waterfall video at f/2.8 1/50 s, 8 seconds long',8],
  ['a waterfall video at f/8 1/125 s, 8 seconds long',8],
  ['a waterfall video at ISO 100 1/50 s, 8 seconds long',8],
  ['a 2 minute 1/50 s shutter clip',120],
  ['a waterfall video with a 1/1,600 s shutter, 8 seconds long',8],
  ['a waterfall video with a 1 / 50 s shutter, 8 seconds long',8],
  ['a waterfall video, shutter speed: 1 / 50 s, 8 seconds long',8],
  ['a waterfall video at aperture 8 1/125 s, 8.5 seconds long',8.5],
  ['a waterfall video at aperture 8 1/4 s, 8.5 seconds long',8.5],
  ['a waterfall video shot manually, 8 1/125 s, 8.5 seconds long',8.5],
 ])('skips the shutter speed in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it.each([
  'a waterfall photo with a 1/50 s shutter',
  'a waterfall photo with a 1/80s shutter',
  'a waterfall photo at f/8 1/125 s',
  'a 1/0 second click',
  'a waterfall photo with a 1/1,250 s shutter',
  '70/80s disco',
  'an 80/90s pop song',
  'a pop song from the 80/90s',
 ])('reports no length for %s',brief=>{
  expect(classifyPrompt(brief)).not.toHaveProperty('durationSeconds');
 });

 it.each([
  ['a 10 second clip',10],
  ['a 0.5 second click, then a 10 second rumble',0.5],
  ['1.5 minutes of music',90],
  ['2 minutes 30 seconds of music',150],
  ['a 2:05 minute song',125],
  ['a ten second clip',10],
  ['an image at aperture f/2.8, with 45 seconds of music',45],
  ['a drum loop in 4/4 10 seconds long',10],
  ['an intro/10 second clip',10],
  ['scene 2 / 10 seconds of rain',10],
  ['an 80/90s rock track, 2 minutes long',120],
  ['a 1980/90s rock track, 2 minutes long',120],
  ['a 2 minute 80/90s track',120],
 ])('keeps the length in %s',(brief,seconds)=>{
  expect(classifyPrompt(brief).durationSeconds).toBe(seconds);
 });

 it('sends the fraction to ElevenLabs sound effects with the unchanged brief',()=>{
  const brief='a 1/2 second click sound effect';
  const id='echo.elevenlabs.sound_generation.sound_generation';
  expect(buildArguments(id,'sfx',brief,classifyPrompt(brief)).arguments)
   .toEqual({text:brief,duration_seconds:0.5});
 });

 it('sends the mixed number to ElevenLabs music with the unchanged brief',()=>{
  const brief='1 1/2 minutes of ambient music',id='echo.elevenlabs.music_generation.generate';
  expect(buildArguments(id,'music',brief,classifyPrompt(brief)).arguments)
   .toEqual({prompt:brief,music_length_ms:90000});
 });
});
