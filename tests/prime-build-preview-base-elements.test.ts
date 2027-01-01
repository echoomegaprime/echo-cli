import {afterEach,describe,expect,it,vi} from 'vitest';
import {proxyPreview} from '../src/prime/build.js';

const base='/api/prime/build/'+'a'.repeat(32)+'/preview/';
const baseTag='<base href="'+base+'">';
const doctype='<!doctype html>';

afterEach(()=>{vi.unstubAllGlobals();});

async function preview(body:string){
 vi.stubGlobal('fetch',async()=>new Response(body,{headers:{'content-type':'text/html'}}));
 return (await proxyPreview(8400,'',base)).data.toString('utf8');
}

const elements=[
 '<base-card>Text</base-card>',
 '<base-card class="wide" data-id="7">Text</base-card>',
 '<BASE-BUTTON TYPE="submit">Send</BASE-BUTTON>',
 '<Base-Card Title="One">Text</Base-Card>',
 '<base-card\n  class="wide"\n  data-id="7"\n>Text</base-card>',
 '<base-card><base-button disabled>Send</base-button></base-card>'
];

const realTags=[
 '<base>',
 '<base href="/app/">',
 '<base href="/app/" target="_blank">',
 '<BASE HREF="/app/">',
 '<base/>',
 '<base href="/app/" />',
 '<base\nhref="/app/">',
 '<base\r\n\thref="/app/"\n>'
];

describe('preview elements named like base',()=>{
 it.each(elements)('keeps %j unchanged',async element=>{
  expect(await preview(doctype+element)).toBe(doctype+baseTag+element);
 });

 it.each(realTags)('removes only the real tag %j',async tag=>{
  for(const element of elements) {
   expect(await preview(doctype+tag+element)).toBe(doctype+baseTag+element);
   expect(await preview(doctype+element+tag)).toBe(doctype+baseTag+element);
  }
 });

 it.each(realTags)('still removes %j from a page without such elements',async tag=>{
  expect(await preview(doctype+tag+'<p>Text</p>')).toBe(doctype+baseTag+'<p>Text</p>');
 });
});
