import {afterEach,describe,expect,it} from 'vitest';
import {createServer,type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {runInNewContext} from 'node:vm';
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

async function preview(type:string,body:string){
 const server=createServer((_request,response)=>{
  response.setHeader('content-type',type);
  response.end(body);
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 servers.push(server);
 return (await proxyPreview((server.address() as AddressInfo).port,'',base)).data.toString('utf8');
}

const run=(code:string):unknown=>runInNewContext(code,{path:'docs/guide/',rooted:'/docs/a.txt'});

const checks:[string,unknown][]=[
 ['path.endsWith("/")',true],
 ['path.endsWith( "/" )',true],
 ['path.endsWith("/",5)',true],
 ['path.endsWith( "/" , 5 )',true],
 ['rooted.startsWith("/")',true],
 ['rooted.startsWith( "/" )',true],
 ['path.startsWith("/",4)',true],
 ['path.startsWith( "/" , 4 )',true],
 ['path.lastIndexOf("/")',10],
 ['path.lastIndexOf( "/" )',10],
 ['path.lastIndexOf("/",9)',4],
 ['path.lastIndexOf( "/" , 9 )',4],
 ['rooted.slice(rooted.lastIndexOf("/")+1)','a.txt']
];
const cases=['"',"'",'`'].flatMap(quote=>checks.map(
 ([code,expected]):[string,unknown]=>[code.replaceAll('"',quote),expected]));

describe('preview slash checks',()=>{
 it.each(cases)('keeps the result of %s in JavaScript',async(code,expected)=>{
  expect(run(code)).toBe(expected);
  const served=await preview('application/javascript',code);
  expect(served).toBe(code);
  expect(run(served)).toBe(expected);
 });

 it.each(cases)('keeps the result of %s in an inline script',async(code,expected)=>{
  const html=await preview('text/html','<p>x</p><script>'+code+'</script><a href="/next">Next</a>');
  const script=/<script>([\s\S]*?)<\/script>/.exec(html)![1];
  expect(script).toBe(code);
  expect(run(script)).toBe(expected);
  expect(html).toContain('<a href="'+base+'next">Next</a>');
 });

 it('still rebases addresses and keeps separators',async()=>{
  const served=await preview('application/javascript',[
   'fetch("/");',
   'location.replace("/");',
   'fetch("/api/items");',
   'seen.push("a/b".split("/").length,["a","b"].join("/"),"a"+"/"+"b");'
  ].join('\n'));
  const seen:unknown[]=[],record=(address:string)=>{seen.push(address);};
  runInNewContext(served,{seen,fetch:record,location:{replace:record}});
  expect(seen).toEqual([base,base,base+'api/items',2,'a/b','a/b']);
 });
});
