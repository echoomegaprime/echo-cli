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
  'denim shorts clip art illustration',
  'clip art of a runner for shorts',
  'Sewing Pattern for Shorts',
  'Embroidered Logo on Shorts',
  'a man shopping for Shorts',
  'a picture of a shorts pattern',
  'a boy with shorts about two sizes too big',
  'a man folding Shorts',
  'a woman searching her wardrobe for Shorts',
  'a man changing into Shorts',
  'a picture of Shorts on a washing line',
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
  'a video of a man swapping his jeans for shorts',
  'a video of a boy reaching for shorts in a drawer',
  'a video of a boy looking in a drawer for shorts',
  'a product video for shorts in red',
  'a product video for shorts and sandals',
  'a video of a logo on Shorts',
  'a denim shorts video',
  'a swim shorts video for our store',
  'a football shorts clip',
  "a men's shorts video",
  'a runner in very short shorts video',
  'a promo video for our shorts collection',
  'a video ad for our shorts sale',
  'a promo video for our shorts',
  'a hiking shorts video for our store',
  'a jean shorts video',
  'a video of a woman searching her wardrobe for shorts',
  'a video of a boy asking his mum for shorts',
  'a video of a tailor measuring a man for shorts',
  'a video of a woman cutting old jeans into shorts',
  'edit a video of a man changing into shorts',
  'change the jeans in this video into shorts',
  'a maroon shorts video',
  'a gold shorts video for our store',
  'a product video for shorts in maroon',
  'make shorts out of old jeans',
  'make shorts for women',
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
  'a 30 second Shorts about baking bread',
  'a 30-second shorts on baking bread',
  'make me a Shorts about baking bread',
  'make me a Shorts',
  'a baker in a Shorts about bread',
  'a video for my Shorts channel',
  'a video for my shorts channel',
  'a clip for Instagram and Shorts',
  'in the style of shorts videos',
  'a video for shorts in black and white',
  'a video about changing tyres for shorts',
  'a video about baking bread on Shorts',
  'a gym Shorts video about squats',
  'a football shorts video about dribbling',
  'a black and white Shorts video about baking bread',
  'a black and white shorts video about baking bread',
  'a Shorts-style video about baking bread',
  'a shorts-style video about baking bread',
  'a Shorts ad for my bakery',
  'A Shorts ad for my bakery',
  'Make Shorts for my bakery channel',
  'make three Shorts for my bakery',
  'make three shorts for my bakery',
  'a man in Paris filming Shorts',
  'create shorts for youtube about baking bread',
  'make three shorts for youtube',
  'Create Shorts for YouTube',
  'create shorts for a bakery',
  'I want to create shorts for my bakery',
  'Make a Shorts of a cat playing piano',
  'make a shorts of my dog surfing',
  'a video of a cat in shorts aspect ratio',
  'a video of a cat in Shorts aspect ratio',
  'a video of a cat in Shorts size',
  'cut this video into shorts',
  'convert this video to shorts',
  'turn my podcast into three shorts',
  'make shorts from this video',
  'a video about looking after a dog for shorts',
  'a video of a chef measuring flour for shorts',
  'a gold shorts video about mining',
 ])('stays tall for %s',brief=>{
  expect(classifyPrompt(brief).aspect).toBe('9:16');
 });

 it.each([
  'a cover image for my Shorts channel',
  'a cover image of Paris for Shorts',
  'Thumbnail for Shorts',
  'an image to post on shorts',
  'a thumbnail for my football Shorts channel',
  'a thumbnail for my football shorts channel',
 ])('sends the tall size for the image brief %s',brief=>{
  expect(request(brief)).toEqual({
   aspect:'9:16',arguments:{prompt:brief,wait:false,width:576,height:1024},
  });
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
