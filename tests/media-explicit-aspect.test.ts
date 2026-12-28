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

describe('a written aspect ratio wins over descriptive words',()=>{
 it.each([
  ['a vertical garden wall, 4:3','4:3',1024,768],
  ['4:3 vertical garden wall','4:3',1024,768],
  ['horizontal stripes on a wall, 9:16','9:16',576,1024],
  ['a square shop banner, 3:4','3:4',768,1024],
  ['a shop banner, 16:9','16:9',1024,576],
  ['a vertical garden wall, 21:9','21:9',1344,576],
 ])('sends the written size for %s',(brief,aspect,width,height)=>{
  expect(request(brief)).toEqual({aspect,arguments:{prompt:brief,wait:false,width,height}});
 });

 it.each([
  'a shop banner, 1:1',
  'horizontal stripes on a wall, 1:1',
  'a vertical garden wall, 1:1',
 ])('sends no size for %s',brief=>{
  expect(request(brief)).toEqual({aspect:'1:1',arguments:{prompt:brief,wait:false}});
 });
});

describe('a brief without a written aspect ratio',()=>{
 it.each([
  ['a shop banner','21:9',1344,576],
  ['horizontal stripes on a wall','16:9',1024,576],
  ['a vertical garden wall','9:16',576,1024],
 ])('takes the size from the word in %s',(brief,aspect,width,height)=>{
  expect(request(brief)).toEqual({aspect,arguments:{prompt:brief,wait:false,width,height}});
 });

 it.each([
  ['a square garden wall','1:1'],
  ['a garden wall',undefined],
 ])('sends no size for %s',(brief,aspect)=>{
  expect(request(brief)).toEqual({aspect,arguments:{prompt:brief,wait:false}});
 });
});
