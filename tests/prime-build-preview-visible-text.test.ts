import {afterEach,describe,expect,it,vi} from 'vitest';
import {proxyPreview} from '../src/prime/build.js';

const base='/api/prime/build/'+'a'.repeat(32)+'/preview/';
const baseTag='<base href="'+base+'">';

afterEach(()=>{vi.unstubAllGlobals();});

async function preview(body:string,type='text/html'){
 vi.stubGlobal('fetch',async()=>new Response(body,{status:200,headers:{'content-type':type}}));
 return (await proxyPreview(8400,'',base)).data.toString('utf8');
}

describe('preview visible text',()=>{
 it.each([
  '<p>Press "/" to search</p>',
  "<p>Press '/' to search</p>",
  '<p>Press `/` to search</p>',
  '<p>See "/help/start", \'/help/keys\' and `/help/all`.</p>',
  '<p>Write url(/x.png) or url( /y.png ) in the sheet</p>',
  '<title>About "/help" and url(/x.png)</title>',
  '<title>The <img srcset="/a.png 2x" src="/a.png"> tag</title>',
  '<textarea><a href="/next">Next</a></textarea>',
  '<pre>fetch("/api/items")\nbackground:url(/x.png)</pre>',
  '<code>\'/api/items\'</code>',
  '<ul><li>GET `/api/items`</li><li>GET "/api/users"</li></ul>',
  '<p>1 < 2 and "/help"</p>',
  '<script>let a=1;</script><p>After "/script"</p><style>p{}</style><p>After "/style"</p>'
 ])('keeps the text of %s',async content=>{
  const html=await preview('<!doctype html><a href="/first">First</a>'+content);
  expect(html).toBe('<!doctype html>'+baseTag+'<a href="'+base+'first">First</a>'+content);
 });

 it.each([
  ['<a href="/next">"/next"</a>','<a href="'+base+'next">"/next"</a>'],
  ["<img src='/a.png'>","<img src='"+base+"a.png'>"],
  ['<div data-src="/a.png"></div>','<div data-src="'+base+'a.png"></div>'],
  ['<a title="1 > 0" href="/next">Next</a>','<a title="1 > 0" href="'+base+'next">Next</a>'],
  [
   '<a title=\'a > b\' data-src=\'/next\'>Next</a>',
   '<a title=\'a > b\' data-src=\''+base+'next\'>Next</a>'
  ],
  [
   '<button onclick="location.href=\'/next\'">\'/next\'</button>',
   '<button onclick="location.href=\''+base+'next\'">\'/next\'</button>'
  ],
  [
   '<script>if(1<2)fetch("/api/items");</script>',
   '<script>if(1<2)fetch("'+base+'api/items");</script>'
  ],
  ['<style>p{background:url(/x.png)}</style>','<style>p{background:url('+base+'x.png)}</style>'],
  [
   '<p style="background:url(/x.png)">url(/x.png)</p>',
   '<p style="background:url('+base+'x.png)">url(/x.png)</p>'
  ]
 ])('still rebases addresses in %s',async(source,expected)=>{
  const html=await preview('<base href="/app/"><p>Press "/"</p>'+source+'<p>"/end"</p>');
  expect(html.replace(baseTag,'')).toBe('<p>Press "/"</p>'+expected+'<p>"/end"</p>');
  expect(html.split(baseTag)).toHaveLength(2);
  expect(html.match(/<base\b/gi)).toHaveLength(1);
 });

 it('rewrites JavaScript responses as before',async()=>{
  const code='show("<p>","/help","</p>");fetch(\'/api/items\');';
  expect(await preview(code,'application/javascript')).toBe(
   'show("<p>","'+base+'help","</p>");fetch(\''+base+'api/items\');');
 });
});
