import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

const IMAGE='echo.media.image_generate';

function request(brief:string){
 return buildArguments(IMAGE,'image',brief,classifyPrompt(brief)).arguments;
}

describe('a style the brief excludes',()=>{
 it.each([
  ['A cartoon fox, not photorealistic',['illustration']],
  ['A photorealistic fox, not anime',['photoreal']],
  ['A photorealistic fox, not a cartoon',['photoreal']],
  ['A watercolour fox without anime',['watercolor']],
  ['A pencil sketch of a fox, not realistic',['sketch']],
  ['An oil painting of a fox, no anime',[]],
  ['A fox, not anime but photorealistic',['photoreal']],
  ['An anime fox, NOT A CARTOON',['anime']],
  ['An anime fox, not hyper-realistic',['anime']],
  ['An anime fox, not photo-realistic',['anime']],
  ['An anime fox, not a realistic photo',['anime']],
  ['An anime fox, not a cartoon drawing',['anime']],
 ])('gives no cue in %s',(brief,styles)=>{
  expect(classifyPrompt(brief)).toMatchObject({kind:'image',styles});
 });

 it('still marks the brief as an image',()=>{
  expect(classifyPrompt('foxes in snow, not anime',{fallback:'chat'}))
   .toMatchObject({kind:'image',styles:[]});
 });

 it('is not sent as the style, and the prompt stays complete',()=>{
  const photoreal='A photorealistic fox, not anime',cartoon='A cartoon fox, not photorealistic';
  expect(request(photoreal)).toEqual({prompt:photoreal,wait:false,style:'photoreal'});
  expect(request(cartoon)).toEqual({prompt:cartoon,wait:false});
 });
});

describe('a style the brief asks for',()=>{
 it.each([
  ['A photorealistic fox, no people',['photoreal']],
  ['An anime fox, no text',['anime']],
  ['Not a painting: a photoreal fox',['photoreal']],
  ['A cartoon fox, not realistic, no music, no voice',['illustration']],
 ])('stays when something else is excluded in %s',(brief,styles)=>{
  expect(classifyPrompt(brief)).toMatchObject({kind:'image',styles});
 });
});
