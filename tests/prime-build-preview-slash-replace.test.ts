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

const marks='a"b\'c`d';
const run=(code:string):unknown=>
 runInNewContext(code,{day:'31/07/2026',iso:'2026-07-31',dash:'-',marks});

const calls:[string,string][]=[
 ['day.replaceAll("/", "-")','31-07-2026'],
 ['day.replaceAll("/","-")','31-07-2026'],
 ['day.replace( "/" , "-" )','31-07/2026'],
 ['day.replace("/", dash)','31-07/2026'],
 ['day.replaceAll("/", () => "-")','31-07-2026'],
 ['day.replaceAll("/","/0")','31/007/02026'],
 ['day.replaceAll("/","/")','31/07/2026'],
 ['iso.replace(/-/g, "/")','2026/07/31'],
 ['iso.replace(/-/g,"/")','2026/07/31'],
 ['iso.replaceAll( /-/g , "/" )','2026/07/31'],
 ['iso.replace(/[/-]/g,"/")','2026/07/31'],
 ['iso.replace(/\\/|-/g,"/")','2026/07/31'],
 ['iso.replaceAll("-","/")','2026/07/31'],
 ['iso.replace( "2026-" , "/" )','/07-31'],
 ['iso.replace(/-/g,"/").replaceAll("/","-")','2026-07-31'],
 ['day.replaceAll("/", "-", )','31-07-2026'],
 ['day.replaceAll("/", dash === ":" ? "\\\\" : "/")','31/07/2026'],
 ['day.replace("/", () => "/")','31/07/2026'],
 ['day.replace("/", dash + "/docs/")','31-/docs/07/2026'],
 ['day.replaceAll("/", (_, at) => { return [at, "/"].join(""); })','312/075/2026'],
 ['day.replace("/", /* a ) */ /[)"]/.test(dash) ? "-" : 4 / 2 + "/")','312/07/2026'],
 ['day.replace("/", `${dash}${")" + "/"}`)','31-)/07/2026'],
 ['day.replace("/", iso.replace("-", () => "/"))','312026/07-3107/2026']
];
const cases=['"',"'",'`'].flatMap((quote):[string,string][]=>[
 ...calls.map(([code,expected]):[string,string]=>[code.replaceAll('"',quote),expected]),
 ['marks.replace(/'+quote+'/g,'+quote+'/'+quote+')',marks.split(quote).join('/')]
]);

describe('preview slash replacements',()=>{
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

 it.each(['"',"'",'`'])('still rebases addresses in %s quotes',async quote=>{
  const served=await preview('application/javascript',[
   'location.replace("/");',
   'location.replace( "/" );',
   'location.replace("/", );',
   'router.replace("/", undefined, {shallow:true});',
   'history.replaceState(null,"","/");',
   'fetch("/");',
   'seen.push("1/2".replace("/","-"));',
   'fetch("/api/items");',
   'seen.push("a/b".split("/").length,["a","b"].join("/"),"a"+"/"+"b");'
  ].join('\n').replaceAll('"',quote));
  const seen:unknown[]=[],record=(address:string)=>{seen.push(address);};
  const history={replaceState:(_state:unknown,_title:string,address:string)=>record(address)};
  const location={replace:record},router={replace:record};
  runInNewContext(served,{seen,history,fetch:record,location,router});
  expect(seen).toEqual(
   [base,base,base,base,base,base,'1-2',base+'api/items',2,'a/b','a/b']);
 });
});
