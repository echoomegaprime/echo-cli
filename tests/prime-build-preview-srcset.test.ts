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

async function preview(body:(port:number)=>string){
 let port=0;
 const server=createServer((_request,response)=>{
  response.setHeader('content-type','text/html');
  response.end(body(port));
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 servers.push(server);
 port=(server.address() as AddressInfo).port;
 return (await proxyPreview(port,'',base)).data.toString('utf8');
}

describe('preview srcset candidates',()=>{
 it.each([
  ['one candidate with a descriptor','/a.png 2x',base+'a.png 2x'],
  ['several candidates','/a.png 1x, /b.png 2x',base+'a.png 1x, '+base+'b.png 2x'],
  ['no space after the comma','/a.png 1x,/b.png 2x',base+'a.png 1x,'+base+'b.png 2x'],
  ['no descriptor on the first','/a.png, /b.png 2x',base+'a.png, '+base+'b.png 2x'],
  ['line breaks','\n /a.png 320w,\n /b.png 640w\n','\n '+base+'a.png 320w,\n '+base+'b.png 640w\n'],
  ['one address without a descriptor','/a.png',base+'a.png'],
  ['an address that has the base',base+'a.png 1x, /b.png 2x',base+'a.png 1x, '+base+'b.png 2x'],
  ['a comma inside an address','/w_1,h_1/a.png 1x',base+'w_1,h_1/a.png 1x'],
  [
   'a comma inside a data address',
   'data:image/jpeg;base64,/9j/4AAQ 1x, /b.png 2x',
   'data:image/jpeg;base64,/9j/4AAQ 1x, '+base+'b.png 2x'
  ],
  [
   'other hosts and relative addresses',
   'https://cdn.invalid/a.png 1x, //cdn.invalid/b.png 2x, c.png 3x, /d.png 4x',
   'https://cdn.invalid/a.png 1x, //cdn.invalid/b.png 2x, c.png 3x, '+base+'d.png 4x'
  ]
 ])('rebases %s',async(_name,value,expected)=>{
  const html=await preview(()=>[
   '<picture><source media="(min-width: 1px)" srcset="'+value+'">',
   "<img alt='x' srcset='"+value+"' src=\"/plain.png\"></picture>"
  ].join(''));
  expect(html).toContain('<source media="(min-width: 1px)" srcset="'+expected+'">');
  expect(html).toContain("<img alt='x' srcset='"+expected+"' src=\""+base+'plain.png">');
 });

 it('turns the loopback address of the app into the base once',async()=>{
  const html=await preview(port=>
   '<img srcset="http://127.0.0.1:'+port+'/a.png 1x, http://localhost:'+port+'/b.png 2x">');
  expect(html).toContain('<img srcset="'+base+'a.png 1x, '+base+'b.png 2x">');
 });

 it('keeps slashes in scripts and rebases images after a script or comment',async()=>{
  const script=[
   '<script>const parts="a/b".split("/");const path="a"+"/"+"b";',
   'const tag=\'<img srcset="\'+pick(parts, /b/)+\'">\';</script>'
  ].join('');
  const html=await preview(()=>[
   '<a href="/next">Next</a><!-- <script> -->',
   '<img srcset="/a.png 1x">'+script+'<img srcset="/b.png 2x">'
  ].join(''));
  expect(html).toContain('<a href="'+base+'next">Next</a>');
  expect(html).toContain(script);
  expect(html).toContain('<img srcset="'+base+'a.png 1x">');
  expect(html).toContain('<img srcset="'+base+'b.png 2x">');
 });
});
