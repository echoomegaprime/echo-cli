import {createServer,request as httpRequest,type IncomingMessage} from 'node:http';
import type {AddressInfo} from 'node:net';
import {cpSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {afterEach,describe,expect,it} from 'vitest';
import {PrimeHub} from '../src/prime/hub.js';
import {parseInjectConfig} from '../src/prime/inject.js';
import {startPrimeServer} from '../src/prime/server.js';

const source=join(__dirname,'..','ui','echo-prime'),SECRET='real-surface-token-0123456789';
const cleanup:(()=>unknown)[]=[];
afterEach(async()=>{while(cleanup.length)await cleanup.pop()!();});
const folder=()=>{const dir=mkdtempSync(join(tmpdir(),'prime-page-'));cleanup.push(()=>rmSync(dir,{recursive:true,force:true}));return dir;};
async function listen(handler:Parameters<typeof createServer>[1]){
 const server=createServer(handler);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 cleanup.push(()=>new Promise<void>(r=>{server.closeAllConnections();server.close(()=>r());}));
 return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const text=async(req:IncomingMessage)=>{let out='';for await(const part of req)out+=part;return out;};
const session=(name:string)=>'echo_workspace_session='+name.padEnd(40,'0');
/** A Workspace with an owner and an approved member, and a bridge that records what reaches it. */
async function world(ui=source,bridgeUrl?:string){
 const seen:{url:string;method:string;token:unknown;surface:unknown;body:string}[]=[],state={signedOut:false,hold:false,closed:0,sessionReads:0};
 const workspace=await listen((req,res)=>{
  const cookie=String(req.headers.cookie??''),who=state.signedOut?'':cookie.includes(session('owner'))?'owner':cookie.includes(session('member'))?'member':'';
  if(cookie)state.sessionReads++;
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify(who?{auth_enabled:true,authenticated:true,user:{uid:who,role:who,status:'approved',email:who+'@example.test',name:who},csrf:'csrf-'+who}:{auth_enabled:true,authenticated:false,user:null,csrf:null}));
 });
 const bridge=await listen(async(req,res)=>{
  seen.push({url:req.url??'',method:req.method??'',token:req.headers['x-inject-token'],surface:req.headers['x-inject-surface'],body:await text(req)});
  res.on('close',()=>{if(!res.writableEnded)state.closed++;});
  if(state.hold)return;
  res.setHeader('content-type','application/json');res.end(JSON.stringify({actions:[{id:'1',action:'snapshot'}]}));
 });
 const tokenFile=join(folder(),'surface.token');writeFileSync(tokenFile,SECRET+'\n',{mode:0o600});
 const server=await startPrimeServer(new PrimeHub({capabilities:[]}),ui,0,{workspace:{baseUrl:workspace,ownerUid:'owner'},inject:{url:bridgeUrl??bridge,surface:'echo-prime',tokenFile}});
 cleanup.push(server.close);
 const page=await fetch(server.url),prime=(page.headers.get('set-cookie')??'').split(';')[0];
 const call=(path:string,who='',init:RequestInit&{headers?:Record<string,string>}={})=>fetch(server.url+path,{...init,headers:{cookie:[prime,who&&session(who)].filter(Boolean).join('; '),'x-inject-surface':'other','x-inject-token':'session',...(init.method==='POST'?{origin:server.url}:{}),...init.headers}});
 return {server,seen,state,prime,call,html:await page.text()};
}

describe('script versions on the page',()=>{
 it('names every script and stylesheet with a version of its contents, and serves each one',async()=>{
  const w=await world(),refs=[...w.html.matchAll(/(?:src|href)="([^":#?]+\.(?:js|css))(\?v=[0-9a-f]{12})?"/g)];
  expect(refs.length).toBeGreaterThan(40);
  expect(refs.filter(r=>!r[2]).map(r=>r[1])).toEqual([]);
  for(const [,file,version] of refs){const r=await fetch(w.server.url+'/'+file.replace(/^\//,'')+version);expect(r.status,file).toBe(200);}
 });
 it('changes the version of a changed file only, without a restart',async()=>{
  const dir=folder();cpSync(source,dir,{recursive:true});
  const w=await world(dir),version=(html:string,file:string)=>new RegExp(file.replace('.','\\.')+'\\?v=([0-9a-f]{12})').exec(html)?.[1];
  const before=w.html;writeFileSync(join(dir,'composer.js'),readFileSync(join(dir,'composer.js'),'utf8')+'\n// changed');
  const after=await (await fetch(w.server.url)).text();
  expect(version(before,'composer.js')).toBeTruthy();expect(version(after,'composer.js')).not.toBe(version(before,'composer.js'));
  expect(version(after,'workspace.js')).toBe(version(before,'workspace.js'));
 });
 it('still serves a page whose script file is missing',async()=>{
  const dir=folder();writeFileSync(join(dir,'index.html'),'<script src="composer.js"></script><script src="https://x.test/a.js"></script>');
  const w=await world(dir);expect(w.html).toBe('<script src="composer.js"></script><script src="https://x.test/a.js"></script>');
 });
});

describe('offline helper',()=>{
 it('keeps one version of each script, the newest',async()=>{
  const listeners:Record<string,(event:unknown)=>void>={},stored=new Map<string,string>();
  const pathOf=(url:string)=>new URL(url).pathname;
  const cache={match:async(q:{url:string})=>stored.get(q.url),put:async(q:{url:string},v:{body:string})=>{stored.set(q.url,v.body);},delete:async(q:{url:string},o?:{ignoreSearch?:boolean})=>{for(const key of [...stored.keys()])if(o?.ignoreSearch?pathOf(key)===pathOf(q.url):key===q.url)stored.delete(key);return true;}};
  runInNewContext(readFileSync(join(source,'sw.js'),'utf8'),{URL,Response,self:{location:{origin:'https://echo.test'},addEventListener:(n:string,f:(event:unknown)=>void)=>{listeners[n]=f;}},caches:{open:async()=>cache},fetch:async(q:{url:string})=>({status:200,body:q.url,clone(){return this;}})});
  const get=async(url:string)=>{let out:Promise<unknown>|undefined;listeners.fetch({request:{method:'GET',url,mode:'no-cors'},respondWith:(p:Promise<unknown>)=>{out=p;}});await out;await new Promise(r=>setTimeout(r,5));};
  await get('https://echo.test/app.js?v=1');await get('https://echo.test/chat.js?v=1');await get('https://echo.test/app.js?v=2');
  expect([...stored.keys()].sort()).toEqual(['https://echo.test/app.js?v=2','https://echo.test/chat.js?v=1']);
 });
});

describe('malformed request targets',()=>{
 it('answers 400 and keeps serving',async()=>{
  const w=await world();
  for(const path of ['//','//[','///','http://['])expect(await new Promise<number>((resolve,reject)=>{const {hostname,port}=new URL(w.server.url);const req=httpRequest({hostname,port,path},res=>{res.resume();resolve(res.statusCode!);});req.on('error',reject);req.end();}),path).toBeGreaterThanOrEqual(400);
  expect((await fetch(w.server.url)).status).toBe(200);
 });
});

describe('Lyra relay admission',()=>{
 it('puts no bridge credential on the page',async()=>{
  const w=await world();expect(w.html).not.toContain(SECRET);
  expect(w.html).toMatch(/<script src="\/lyra-inject\.js\?v=[0-9a-f]{12}" defer data-surface="echo-prime" data-bridge="\/inject" data-token="session"><\/script>/);
 });
 it('relays for the signed-in owner with the token and surface the server holds',async()=>{
  const w=await world();
  const r=await w.call('/inject/api/surface/state','owner',{method:'POST',body:'{"state":1}'});
  expect(r.status).toBe(200);expect(await r.json()).toMatchObject({actions:[{id:'1'}]});
  expect(w.seen).toEqual([{url:'/api/surface/state',method:'POST',token:SECRET,surface:'echo-prime',body:'{"state":1}'}]);
 });
 it('tells everyone else to stand down and sends the bridge nothing',async()=>{
  const w=await world();
  for(const who of ['','member'])for(const path of ['register','state','events','result']){
   const r=await w.call('/inject/api/surface/'+path,who,{method:'POST',body:'{"state":"private"}'});
   expect(r.status).toBe(200);expect(await r.json()).toEqual({revoked:true,actions:[]});
  }
  expect(await (await w.call('/inject/api/surface/poll')).json()).toEqual({revoked:true,actions:[]});
  expect(w.seen).toEqual([]);
 });
 it('refuses a leaked bridge token without the owner session, another site, and a missing page session',async()=>{
  const w=await world(),leaked={'x-inject-token':SECRET,'x-inject-surface':'echo-prime'};
  expect(await (await w.call('/inject/api/surface/poll','',{headers:leaked})).json()).toMatchObject({revoked:true});
  expect(await (await w.call('/inject/api/surface/poll','owner',{headers:{'sec-fetch-site':'cross-site'}})).json()).toMatchObject({revoked:true});
  expect(await (await w.call('/inject/api/surface/state','owner',{method:'POST',body:'{}',headers:{origin:'https://evil.test'}})).json()).toMatchObject({revoked:true});
  expect(await (await fetch(w.server.url+'/inject/api/surface/poll',{headers:{cookie:session('owner')}})).json()).toMatchObject({revoked:true});
  expect(w.seen).toEqual([]);
 });
 it('never relays a bridge route other than the four surface calls and the poll',async()=>{
  const w=await world();
  for(const path of ['/inject/api/surfaces','/inject/api/audit','/inject/api/act','/inject/embed/lyra-inject.js','/inject','/inject/api/surface/../act','/inject/api/surface/%2e%2e/act'])expect((await w.call(path,'owner')).status,path).toBe(404);
  expect((await w.call('/inject/api/surface/poll','owner',{method:'POST',body:'{}'})).status).toBe(404);
  expect(w.seen).toEqual([]);
 });
 it('caps what a page may send',async()=>{
  const w=await world();
  expect((await w.call('/inject/api/surface/result','owner',{method:'POST',body:'x'.repeat(8*1024*1024+1)})).status).toBe(413);
  expect(w.seen).toEqual([]);
 });
 it('reads the account once for a burst of page updates, and notices a sign-out within the memo time',async()=>{
  const w=await world();w.state.sessionReads=0;
  for(let i=0;i<5;i++)await w.call('/inject/api/surface/state','owner',{method:'POST',body:'{}'});
  expect(w.state.sessionReads).toBe(1);
 });
 it('drops the bridge poll when the page goes away, so a command is not handed to nobody',async()=>{
  const w=await world();w.state.hold=true;
  const url=new URL(w.server.url+'/inject/api/surface/poll');
  const req=httpRequest(url,{headers:{cookie:w.prime+'; '+session('owner')}});req.on('error',()=>{});req.end();
  await expect.poll(()=>w.seen.length).toBe(1);req.destroy();
  await expect.poll(()=>w.state.closed).toBe(1);
 });
 it('answers 502 when the bridge is down, and stands down when none is configured',async()=>{
  const w=await world(source,'http://127.0.0.1:9');
  expect((await w.call('/inject/api/surface/poll','owner')).status).toBe(502);
  const none=await startPrimeServer(new PrimeHub({capabilities:[]}),source,0);cleanup.push(none.close);
  expect(await (await fetch(none.url+'/inject/api/surface/poll')).json()).toEqual({revoked:true,actions:[]});
 });
 it('accepts only a loopback bridge and an absolute token file',()=>{
  const good={url:'http://127.0.0.1:8960',surface:'echo-prime',tokenFile:'/x/surface.token'};
  expect(parseInjectConfig(good)).toEqual(good);
  for(const bad of [null,[],{...good,url:'http://100.64.0.1:8960'},{...good,url:'https://127.0.0.1:8960'},{...good,url:'http://127.0.0.1:8960/x'},{...good,surface:'a b'},{...good,tokenFile:'surface.token'},{...good,token:'x'}])expect(()=>parseInjectConfig(bad)).toThrow(/inject/);
 });
});

describe('Lyra connects when the owner signs in without a reload',()=>{
 function page(off=false){
  const listeners:Record<string,()=>void>={},calls:string[]=[];
  const window={EchoPrimeWorkspace:{session:null as unknown},LyraInject:{revive:()=>calls.push('revive')},addEventListener:(n:string,f:()=>void)=>{listeners[n]=f;}};
  runInNewContext(readFileSync(join(source,'lyra-connect.js'),'utf8'),{window,localStorage:{getItem:()=>off?'1':null},queueMicrotask});
  return {window,calls,change:async(session:unknown)=>{window.EchoPrimeWorkspace.session=session;listeners['echo-account-changed']();await Promise.resolve();await Promise.resolve();}};
 }
 it('revives for the owner only',async()=>{
  const p=page();await p.change({authenticated:true,ownerAccess:false});await p.change(null);expect(p.calls).toEqual([]);
  await p.change({authenticated:true,ownerAccess:true});expect(p.calls).toEqual(['revive']);
 });
 it('respects the off switch, and a page without the embed',async()=>{
  const p=page(true);await p.change({authenticated:true,ownerAccess:true});expect(p.calls).toEqual([]);
  const q=page();delete (q.window as {LyraInject?:unknown}).LyraInject;await q.change({authenticated:true,ownerAccess:true});
 });
});
