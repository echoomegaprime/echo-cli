import {describe, expect, it} from 'vitest';
import {classifyPrompt} from '../src/prime/media.js';

describe('everyday objects named track, frame or clip',()=>{
 it.each([
  'A steam train on a railway track through snowy mountains',
  'A race car on a wet race track at night',
  'A runner on a running track at sunrise',
  'A train track in the fog',
  'An antique wooden frame hanging on a brick wall',
  'A wooden frame by a window',
  'A pair of glasses with a thick black frame',
  'A paper clip on a wooden desk',
  'A hair clip on a marble shelf',
 ])('asks for a picture in %s',brief=>{
  expect(classifyPrompt(brief).kind).toBe('image');
 });

 it('leaves the mode the user chose in charge',()=>{
  expect(classifyPrompt('A paper clip on a wooden desk',{hint:'video'}))
   .toMatchObject({kind:'video',confidence:1,source:'hint'});
 });

 it('keeps the fallback for a brief without any cue',()=>{
  expect(classifyPrompt('zzzz qqqq')).toMatchObject({kind:'image',confidence:0.3});
  expect(classifyPrompt('zzzz qqqq',{fallback:'chat'}))
   .toMatchObject({kind:'chat',confidence:0.3});
 });
});

describe('track, frame and clip as media words',()=>{
 it.each([
  'a techno track',
  'an 80s rock track',
  'a lofi hip hop beat',
  'a rock track about a race car',
  'Upbeat electronic track around 90 bpm, bright and playful, instrumental only.',
  'a running track at 160 bpm',
  'an upbeat running track',
  'Compose a running track with heavy drums',
  'a running track for my gym playlist',
 ])('still asks for music in %s',brief=>{
  expect(classifyPrompt(brief).kind).toBe('music');
 });

 it.each([
  'a ten second clip of waves',
  'a clip of a harbour at dawn',
  'a reel about baking bread',
  'video clip footage trailer',
  'a clip of a paper clip on a desk',
  'A fox leaps over a wooden frame, 24 frames per second',
  'A man puts on his glasses in the last frame',
 ])('still asks for a video in %s',brief=>{
  expect(classifyPrompt(brief).kind).toBe('video');
 });
});
