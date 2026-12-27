import {afterEach,describe,expect,it} from 'vitest';
import {createServer,type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {proxyPreview} from '../src/prime/build.js';

const servers:Server[]=[];
const base='/api/prime/build/'+'a'.repeat(32)+'/preview/';

afterEach(async()=>{while(servers.length){const server=servers.pop()!;server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}});

async function preview(type:string,body:string){
 const server=createServer((_request,response)=>{response.setHeader('content-type',type);response.end(body);});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));servers.push(server);
 return proxyPreview((server.address() as AddressInfo).port,'',base);
}

describe('preview slash separators',()=>{
 it('keeps slash separators in JavaScript while rebasing other absolute strings',async()=>{
  const result=await preview('application/javascript',[
   'const splitA="a/b".split("/");',
   "const splitB='a/b'.split( '/' );",
   'const joinA=["a","b"].join(`/`);',
   "const joinB=['a','b'].join( '/' );",
   'const concat="a"+"/"+"b";',
   'fetch("/"); fetch("/api/data");',
   'location.href="/";'
  ].join('\n'));
  const text=result.data.toString();
  expect(text).toContain('split("/")');
  expect(text).toContain("split( '/' )");
  expect(text).toContain('join(`/`)');
  expect(text).toContain("join( '/' )");
  expect(text).toContain('"a"+"/"+"b"');
  expect(text).toContain('fetch("'+base+'");');
  expect(text).toContain('fetch("'+base+'api/data");');
  expect(text).toContain('location.href="'+base+'";');
 });

 it('applies the same separator rule inside HTML but still rebases href and CSS URLs',async()=>{
  const result=await preview('text/html',[
   '<script>const parts="a/b".split("/");const path="a"+"/"+"b";</script>',
   '<a href="/">Root</a><a href="/next">Next</a>',
   '<style>body{background:url(/x.png)}</style>'
  ].join(''));
  const text=result.data.toString();
  expect(text).toContain('split("/")');
  expect(text).toContain('"a"+"/"+"b"');
  expect(text).toContain('<a href="'+base+'">Root</a>');
  expect(text).toContain('<a href="'+base+'next">Next</a>');
  expect(text).toContain('url('+base+'x.png)');
 });
});
