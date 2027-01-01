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

describe('a shape word directly before banner',()=>{
 it.each([
  'a vertical banner for a coffee shop',
  'Vertical Banner for a coffee shop',
  'a vertical banner with horizontal stripes',
  'a vertical banner for a shop in the town square',
 ])('asks for a tall picture for %s',brief=>{
  expect(request(brief)).toEqual({
   aspect:'9:16',arguments:{prompt:brief,wait:false,width:576,height:1024},
  });
 });

 it.each([
  'a square banner for a coffee shop',
  'a square banner with vertical stripes',
  'a square banner with horizontal stripes',
 ])('sends no size for %s',brief=>{
  expect(request(brief)).toEqual({aspect:'1:1',arguments:{prompt:brief,wait:false}});
 });
});

describe('a banner without a vertical or square shape',()=>{
 it.each([
  'a banner for a coffee shop',
  'a horizontal banner for a coffee shop',
  'a banner in the town square for a bakery',
 ])('stays very wide for %s',brief=>{
  expect(request(brief)).toEqual({
   aspect:'21:9',arguments:{prompt:brief,wait:false,width:1344,height:576},
  });
 });
});

describe('a written ratio on a shaped banner',()=>{
 it.each([
  ['a vertical banner for a coffee shop, 16:9','16:9',1024,576],
  ['a square banner for a coffee shop, 3:4','3:4',768,1024],
  ['a square shop banner, 3:4','3:4',768,1024],
 ])('wins over the words in %s',(brief,aspect,width,height)=>{
  expect(request(brief)).toEqual({aspect,arguments:{prompt:brief,wait:false,width,height}});
 });
});
