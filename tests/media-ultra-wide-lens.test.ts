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

describe('an ultra-wide angle or lens',()=>{
 it.each([
  'an ultra-wide angle view of a cathedral',
  'an ultrawide angle view of a cathedral',
  'an ultra-wide-angle view of a cathedral',
  'an ultrawide-angle view of a cathedral',
  'An Ultra-Wide Angle view of a cathedral',
  'a canyon seen through an ultra-wide lens',
  'a canyon seen through an ultrawide lens',
  'a canyon seen through an ULTRA-WIDE LENS',
 ])('names no shape and sends no size for %s',brief=>{
  const result=request(brief);
  expect(result.classification).not.toHaveProperty('aspect');
  expect(result.arguments).toEqual({prompt:brief,wait:false});
 });

 it.each([
  ['an ultra-wide angle view of a cathedral in a vertical picture','9:16',576,1024],
  ['a horizontal picture of a canyon through an ultra-wide lens','16:9',1024,576],
  ['an ultra-wide angle view of a harbor for a shop banner','21:9',1344,576],
  ['an ultra-wide angle view of a harbor, ultrawide','21:9',1344,576],
 ])('leaves the shape to the other word in %s',(brief,aspect,width,height)=>{
  const result=request(brief);
  expect(result.classification.aspect).toBe(aspect);
  expect(result.arguments).toEqual({prompt:brief,wait:false,width,height});
 });

 it.each([
  ['an ultra-wide angle view of a cathedral, 21:9','21:9',1344,576],
  ['an ultra-wide angle view of a cathedral, 16:9','16:9',1024,576],
 ])('leaves the shape to the written ratio in %s',(brief,aspect,width,height)=>{
  const result=request(brief);
  expect(result.classification.aspect).toBe(aspect);
  expect(result.arguments).toEqual({prompt:brief,wait:false,width,height});
 });
});

describe('a very wide shape word without angle or lens directly after it',()=>{
 it.each([
  'an ultrawide view of a cathedral',
  'an ultra-wide view of a cathedral',
  'an ultra-wide view of a cathedral from a low angle',
  'a cathedral, ultra-wide',
  'a cinemascope view of a cathedral',
  'a banner for a coffee shop',
 ])('stays very wide for %s',brief=>{
  const result=request(brief);
  expect(result.classification.aspect).toBe('21:9');
  expect(result.arguments).toEqual({prompt:brief,wait:false,width:1344,height:576});
 });
});
