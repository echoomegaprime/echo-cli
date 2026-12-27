import {describe, expect, it} from 'vitest';
import {buildArguments, classifyPrompt} from '../src/prime/media.js';

const IMAGE='echo.media.image_generate',VIDEO='echo.media.video_generate';

describe('on-prem image size follows the aspect ratio in the brief',()=>{
 it.each([
  ['4:3',1024,768],
  ['3:4',768,1024],
  ['16:9',1024,576],
  ['9:16',576,1024],
  ['21:9',1344,576],
 ])('sends the size for %s in the request and the template',(aspect,width,height)=>{
  const brief=`a harbour at dawn, ${aspect}`;
  const classification=classifyPrompt(brief);
  expect(classification.aspect).toBe(aspect);
  const built=buildArguments(IMAGE,'image',brief,classification);
  expect(built.arguments).toEqual({prompt:brief,wait:false,width,height});
  expect(built.template.fixed).toEqual({wait:false,width,height});
 });

 it.each([
  ['a harbour at dawn, 1:1','1:1'],
  ['a harbour at dawn',undefined],
 ])('sends no size for %s',(brief,aspect)=>{
  const classification=classifyPrompt(brief);
  expect(classification.aspect).toBe(aspect);
  const built=buildArguments(IMAGE,'image',brief,classification);
  expect(built.arguments).toEqual({prompt:brief,wait:false});
  expect(built.template.fixed).toEqual({wait:false});
 });

 it.each([
  ['an anime fox, 4:3','anime',1024,768],
  ['a photoreal fox, 3:4','photoreal',768,1024],
 ])('keeps the style next to the size for %s',(brief,style,width,height)=>{
  expect(buildArguments(IMAGE,'image',brief,classifyPrompt(brief)).arguments)
   .toEqual({prompt:brief,wait:false,style,width,height});
 });

 it.each(['4:3','3:4'])('adds no size to a video request for %s',aspect=>{
  const brief=`a clip of a harbour at dawn, ${aspect}`;
  const classification=classifyPrompt(brief);
  expect(classification.aspect).toBe(aspect);
  const built=buildArguments(VIDEO,'video',brief,classification);
  expect(built.arguments).toEqual({prompt:brief,wait:false});
  expect(built.template.fixed).toEqual({wait:false});
 });
});
