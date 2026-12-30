import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

const IMAGE='echo.media.image_generate';

function request(brief:string){
 const classification=classifyPrompt(brief);
 return {
  aspect:classification.aspect,
  arguments:buildArguments(IMAGE,'image',brief,classification).arguments,
 };
}

describe('shorts as clothing',()=>{
 it.each([
  'a runner in red shorts on a beach',
  'a boy wearing denim shorts',
  'a man in swim shorts and a straw hat',
  'football shorts on a washing line',
 ])('names no shape and sends no size for %s',brief=>{
  const classification=classifyPrompt(brief);
  expect(classification).not.toHaveProperty('aspect');
  expect(buildArguments(IMAGE,'image',brief,classification).arguments)
   .toEqual({prompt:brief,wait:false});
 });

 it.each([
  'a video of a runner in red shorts',
  'a runner in red shorts video',
  'a product video for shorts made of linen',
  'a product video for Shorts made of linen',
  'a product video for shorts with deep pockets',
  'a video of a man shopping for shorts',
 ])('names no shape for the video brief %s',brief=>{
  expect(classifyPrompt(brief)).not.toHaveProperty('aspect');
 });

 it('leaves a square shape in charge',()=>{
  const brief='a square picture of a runner in red shorts';
  expect(request(brief)).toEqual({aspect:'1:1',arguments:{prompt:brief,wait:false}});
 });

 it.each([
  ['a vertical picture of a runner in red shorts','9:16',576,1024],
  ['a horizontal picture of a runner in red shorts','16:9',1024,576],
  ['a runner in red shorts, 4:3','4:3',1024,768],
 ])('leaves the named shape in charge for %s',(brief,aspect,width,height)=>{
  expect(request(brief)).toEqual({aspect,arguments:{prompt:brief,wait:false,width,height}});
 });
});

describe('Shorts as the video format',()=>{
 it.each([
  'a clip for YouTube shorts',
  'a clip for YouTube Shorts',
  'a shorts video about baking bread',
  'a funny shorts clip about baking bread',
  'a video for Shorts about baking bread',
  'a video for shorts about baking bread',
  'a video about baking bread for Shorts',
  'a video about baking bread in shorts format',
  'help me with a shorts video about baking bread',
  'help me with shorts videos about baking bread',
  'a baker in a shorts video',
  'a baker in a funny shorts video',
  'a baker in the shorts video',
  'in the style of a shorts video',
  'a video about baking bread for shorts',
  'a clip for shorts made with old photos',
  'a video about baking bread #shorts',
 ])('stays tall for %s',brief=>{
  expect(classifyPrompt(brief).aspect).toBe('9:16');
 });
});

describe('the other words for a tall shape',()=>{
 it.each([
  'a vertical garden wall',
  'a reel about baking bread',
  'a tiktok about baking bread',
  'a phone wallpaper of a forest',
 ])('stay tall for %s',brief=>{
  expect(classifyPrompt(brief).aspect).toBe('9:16');
 });
});
