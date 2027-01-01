import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

const IMAGE='echo.media.image_generate';

function request(brief:string){
 const classification=classifyPrompt(brief);
 return {
  classification,
  arguments:buildArguments(IMAGE,'image',brief,classification).arguments,
 };
}

describe('shorts as clothing',()=>{
 it.each([
  'a runner in red shorts on a beach',
  'a boy wearing denim shorts',
  'a man in swim shorts and a straw hat',
  'football shorts on a washing line',
  'a pair of denim shorts on a chair',
  'New Belt for Shorts',
  'Coffee Stain on Shorts',
  'new shorts for my son',
  'some shorts for my holiday',
  'some shorts for my business trip',
  'two shorts for my boys',
  'make shorts for my son',
  'make shorts for my nephew',
  'make some shorts for my summer holiday',
  'make shorts for my grandson',
  'make shorts for summer',
  'make shorts for my business trip',
  'a dog carrying Shorts',
  'a picture of shorts for an article about summer fashion',
  'a model holding shorts for an article about summer fashion',
  'a picture of shorts in red and gold',
  'a girl in a tank top and shorts for a blog post about summer',
  'a man holding shorts for a blog post about summer fashion',
  'a man holding shorts for a story about summer',
  'a man holding shorts for a poster about summer',
  'a runner in the shorts from the movie Forrest Gump',
  'a man with shorts from an 80s film',
  'a man in a straw hat and shorts about fifty years old',
  'a man with a straw hat and shorts for YouTube',
  'make comfortable shorts for my business',
  'a man in "shorts" on a beach',
 ])('names no shape and sends no size for %s',brief=>{
  const result=request(brief);
  expect(result.classification).not.toHaveProperty('aspect');
  expect(result.arguments).toEqual({prompt:brief,wait:false});
 });

 it.each([
  'a video of a runner in red shorts',
  'a clip of a runner wearing black shorts',
  'a promo video for our shorts',
  'a denim shorts video',
  'a video of a belt for shorts',
  'a video of a leather belt for my shorts',
  'a video of a tailor cutting denim for shorts',
  'a video of a man shivering, too cold for shorts',
  'a video of a man shopping for Shorts in red',
  'a video for Shorts made of linen',
  'a video of a towel worn as Shorts',
  'a video of a woman sewing a pocket for shorts',
  'a video of a woman sewing a patch for shorts',
  'a video of a shop display for shorts',
 ])('names no shape for %s',brief=>{
  const classification=classifyPrompt(brief);
  expect(classification.kind).toBe('video');
  expect(classification).not.toHaveProperty('aspect');
 });

 it.each([
  'a square picture of a runner in red shorts',
  'a square picture of shorts for an article about summer fashion',
 ])('leaves a square shape to the square rule for %s',brief=>{
  const result=request(brief);
  expect(result.classification.aspect).toBe('1:1');
  expect(result.arguments).toEqual({prompt:brief,wait:false});
 });

 it.each([
  ['a vertical picture of a runner in red shorts','9:16',576,1024],
  ['a horizontal picture of a runner in red shorts','16:9',1024,576],
  ['a runner in red shorts, 4:3','4:3',1024,768],
 ])('leaves the shape to the named shape in %s',(brief,aspect,width,height)=>{
  const result=request(brief);
  expect(result.classification.aspect).toBe(aspect);
  expect(result.arguments).toEqual({prompt:brief,wait:false,width,height});
 });
});

describe('shorts as the video format',()=>{
 it.each([
  'a clip for YouTube shorts',
  'a clip for YouTube Shorts',
  'a shorts video about baking bread',
  'a video for Shorts about baking bread',
  'a 30 second Shorts about baking bread',
  'a black and white shorts video about trains',
  'cut my podcast into three shorts',
  'a runner in red shorts in a clip for YouTube Shorts',
  'three shorts about cats',
  'make three shorts for my bakery',
  'a funny shorts for my bakery',
  'shorts from my podcast',
  'upload this mountain picture to shorts',
  'a football shorts video about the cup final',
  'Make three Shorts on baking bread',
  'Make three Shorts on the history of Rome',
  'three shorts on baking bread',
  'three shorts for my bakery',
  'make a funny cat Shorts',
  'make three cooking Shorts for kids',
  'a video of a belt for Shorts',
  'a video of a mountain for shorts',
  'a video for Shorts in red and gold',
  'a video for Shorts with cotton candy',
  'a clip for Shorts, shop tour of my bakery',
  'a clip for shorts, shop tour of my bakery',
  'a video of a cat dancing to upload as Shorts',
  'upload this mountain picture as shorts',
  'make shorts for our product launch',
  'film shorts for summer',
  'three shorts for kids about dinosaurs',
  'a series of shorts for kids about dinosaurs',
  'a clip for YouTube/Shorts',
  'a clip for YouTube (Shorts)',
  'a clip for YouTube "Shorts"',
  'a clip for "Shorts"',
  "a clip for YouTube's Shorts",
  'a clip for YouTube, Shorts',
  'a clip for Instagram/Shorts',
  'create viral shorts for my bakery',
  'create engaging shorts for my bakery',
  'create cooking shorts for my bakery',
  'three funny shorts for my bakery',
  'Shorts: how to bake bread',
  'Shorts on how to bake bread',
  'cut three shorts from this video',
  'a video of a fireworks display for shorts',
 ])('asks for a tall picture for %s',brief=>{
  const result=request(brief);
  expect(result.classification.aspect).toBe('9:16');
  expect(result.arguments).toEqual({prompt:brief,wait:false,width:576,height:1024});
 });

 it.each([
  'an image of a mountain for Shorts',
  'a picture for my Shorts',
  'a photo for Shorts',
  'a photo for shorts',
  'a background for Shorts',
  'a background for shorts',
  'an intro for my Shorts',
  'an intro for shorts',
  'a mountain photo for my channel on Shorts',
  'a Shorts picture of a mountain',
  'an image of a mountain for Shorts in red and gold',
 ])('asks for a tall picture when no video is named in %s',brief=>{
  const result=request(brief);
  expect(result.classification.aspect).toBe('9:16');
  expect(result.arguments).toMatchObject({prompt:brief,wait:false,width:576,height:1024});
 });

 it.each([
  ['a banner for YouTube shorts','21:9'],
  ['a square banner for a shorts video','1:1'],
  ['a clip for YouTube shorts, 4:3','4:3'],
 ])('still yields to the banner or the written ratio in %s',(brief,aspect)=>{
  expect(classifyPrompt(brief).aspect).toBe(aspect);
 });
});

describe('the other words for a tall picture',()=>{
 it.each([
  'a vertical garden wall',
  'a reel about baking bread',
  'a tiktok about baking bread',
  'a phone wallpaper of a forest',
 ])('keep 9:16 for %s',brief=>{
  expect(classifyPrompt(brief).aspect).toBe('9:16');
 });
});
