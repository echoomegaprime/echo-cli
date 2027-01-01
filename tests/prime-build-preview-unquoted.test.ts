import {afterEach,describe,expect,it} from 'vitest';
import {createServer,type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {proxyPreview} from '../src/prime/build.js';

const servers:Server[]=[];
const base='/api/prime/build/'+'a'.repeat(32)+'/preview/';

afterEach(async()=>{
 while(servers.length){
  const server=servers.pop()!;
  server.closeAllConnections();
  await new Promise<void>(resolve=>server.close(()=>resolve()));
 }
});

async function preview(body:string){
 const server=createServer((_request,response)=>{
  response.setHeader('content-type','text/html');
  response.end(body);
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 servers.push(server);
 return (await proxyPreview((server.address() as AddressInfo).port,'',base)).data.toString('utf8');
}

describe('preview unquoted attributes',()=>{
 it.each([
  ['<script defer src=/assets/app.js></script>','<script defer src='+base+'assets/app.js></script>'],
  ['<link rel=stylesheet href=/assets/app.css>','<link rel=stylesheet href='+base+'assets/app.css>'],
  ['<IMG SRC=/a.png alt=x>','<IMG SRC='+base+'a.png alt=x>'],
  ['<img srcset=/a.png src=/b.png>','<img srcset='+base+'a.png src='+base+'b.png>'],
  ['<a href=/about>About</a>','<a href='+base+'about>About</a>'],
  ['<video poster=/a.png src=/a.mp4>','<video poster='+base+'a.png src='+base+'a.mp4>'],
  ['<form action=/send method=post>','<form action='+base+'send method=post>'],
  ['<a href=/>Root</a>','<a href='+base+'>Root</a>'],
  ['<a href=/docs/>Docs</a>','<a href='+base+'docs/>Docs</a>'],
  ['<a href=/find?q=1&r=/x#top>Find</a>','<a href='+base+'find?q=1&r=/x#top>Find</a>'],
  ['<a title="1 > 0" href=/about>','<a title="1 > 0" href='+base+'about>'],
  ['<a data-note=it\'s href=/about>','<a data-note=it\'s href='+base+'about>'],
  ['<a href="/next" id=x>Next</a>','<a href="'+base+'next" id=x>Next</a>']
 ])('rebases %s',async(source,expected)=>{
  expect(await preview('<p>x</p>'+source)).toContain(expected);
 });

 it.each([
  '//cdn.invalid/a.js','https://cdn.invalid/a/b','next/page','#top',base+'next',base
 ])('keeps the address %s',async address=>{
  const html=await preview('<p>x</p><a href='+address+'>Next</a>');
  expect(html).toContain('<a href='+address+'>Next</a>');
 });

 it.each([
  '<p>Write src=/x or href=/x here, 1 < 2 href=/x</p>',
  '<p title="src=/x href=/x">Title</p>',
  '<p title=\'see <a href=/x> here\'>Title</p>',
  '<!-- <script src=/x></script> <a href=/x> -->',
  '<script>const tag="<img src=/x>";if(1<n)go(\'<a href=/x>\');</script>',
  '<textarea><a href=/x></textarea>'
 ])('keeps text that looks like an attribute in %s',async content=>{
  const html=await preview(content+'<a href=/about>About</a>'+content);
  expect(html.split(content)).toHaveLength(3);
  expect(html).toContain('<a href='+base+'about>About</a>');
  expect(html.match(/<base\b/g)).toHaveLength(1);
 });
});
