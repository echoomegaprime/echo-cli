import {afterEach,expect,it,vi} from 'vitest';
import {createServer,type RequestListener} from 'node:http';
import {chmodSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {startPrimeServer} from '../src/prime/server.js';
import {PrimeHub} from '../src/prime/hub.js';
import {openSwarmHud} from '../src/prime/swarm-hud.js';

const cleanup:Array<()=>Promise<void>|void>=[];
afterEach(async()=>{for(const f of cleanup.splice(0).reverse())await f();});
const id='run_'+'a'.repeat(32),other='run_'+'b'.repeat(32),api='/api/prime/hud/runs';
async function listener(fn:RequestListener){
 const server=createServer(fn);
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 cleanup.push(()=>{server.closeAllConnections();server.close();});
 return 'http://127.0.0.1:'+(server.address() as {port:number}).port;
}
async function setup(){
 const directory=mkdtempSync(join(tmpdir(),'prime-hud-'));
 cleanup.push(()=>rmSync(directory,{recursive:true,force:true}));
 mkdirSync(join(directory,'swarm-assets'));
 writeFileSync(join(directory,'swarm-assets','index.html'),'<title>HUD</title>');
 writeFileSync(join(directory,'swarm-assets','app.js'),'void 0;');
 writeFileSync(join(directory,'index.html'),'Prime');
 const ws=await listener((req,res)=>{
  const account=req.headers.cookie?.split('=')[1]?.slice(0,1);
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify(account?{authenticated:true,user:{uid:account,role:account==='m'?'member':'owner',status:'approved'},csrf:'fixture-'+account}:{authenticated:false,user:null,csrf:null}));
 });
 const traceToken='x'.repeat(38);
 const stream={hold:false},seen:string[]=[];
 const traceUrl=await listener((req,res)=>{
  if(req.headers.authorization!=='Bearer '+traceToken||req.headers.cookie){res.writeHead(403).end();return;}
  seen.push(req.url??'');
  if(req.url?.endsWith('/events')){
   res.writeHead(200,{'Content-Type':'text/event-stream'});
   res.write('event: trace\ndata: '+JSON.stringify({run_id:id,done:!stream.hold})+'\n\n');
   if(!stream.hold)res.end();
   return;
  }
  res.setHeader('content-type','application/json');
  const asked=req.url?.startsWith('/runs?ids=')?req.url.slice(10).split(','):null;
  res.end(JSON.stringify(asked?{runs:[id,other].filter(r=>asked.includes(r)).map(r=>({run_id:r,done:true}))}:{run_id:id,done:true}));
 });
 const invoke=vi.fn(async()=>({status_code:202,body:{run_id:id.slice(4)}}));
 const busy=vi.fn(async()=>false);
 const start=async(dailyLimit=2,roles=['owner'])=>{
  const p=await startPrimeServer(new PrimeHub({capabilities:[],sdk:{invoke,read:vi.fn(),search:vi.fn()}}),directory,0,
    {workspace:{baseUrl:ws,ownerUid:'a'},swarmHud:{directory,roles,traceUrl,traceToken,dailyLimit,rateSeconds:120,busy}});
  cleanup.push(p.close);
  const cookie=(await fetch(p.url)).headers.get('set-cookie')!.split(';')[0];
  return (account:string,path=api,data?:unknown,csrf='fixture-'+account)=>fetch(p.url+path,{
   method:data?'POST':'GET',headers:{cookie:cookie+(account?'; echo_workspace_session='+account.repeat(32):''),origin:p.url,
    'x-prime-request':'1','x-echo-csrf':csrf,'content-type':'application/json'},body:data?JSON.stringify(data):undefined});
 };
 return {start,busy,invoke,stream,seen,directory,call:await start()};
}
it('only shows the model inventory to the pinned owner, without submitting a run',async()=>{
 const {call,invoke}=await setup();
 const path='/api/prime/hud/models';
 expect((await call('m',path)).status).toBe(403);
 expect((await call('b',path)).status).toBe(403);
 const response=await call('a',path);
 expect(response.status).toBe(200);
 const payload=await response.json();
 expect(Array.isArray(payload.models)).toBe(true);
 expect(invoke).not.toHaveBeenCalled();
});
it('requires a signed-in approved member, protects direct links, and pins the owner',async()=>{
 const {call,invoke}=await setup();
 expect((await call('','/swarm')).status).toBe(401);
 expect((await call('')).status).toBe(401);
 const shell=await call('m','/swarm/run/'+id+'?t=1');
 expect(shell.status).toBe(200);
 expect(shell.headers.get('set-cookie')).toContain('echo_prime=');
 expect((await call('m','/swarm-assets/app.js')).status).toBe(200);
 for(const account of ['m','b'])expect((await call(account,api,{objective:'hello'})).status).toBe(403);
 expect((await call('a',api,{objective:'hello'},'invalid')).status).toBe(403);
 expect(invoke).not.toHaveBeenCalled();
});
it('fails closed during certification and rejects unapproved request fields',async()=>{
 const {call,busy,invoke,start}=await setup();
 expect((await (await start(2,[]))('a',api,{objective:'hello'})).status).toBe(403);
 expect((await call('a',api,{objective:'hello',budget:{}})).status).toBe(400);
 busy.mockResolvedValue(true);
 expect((await call('a',api,{objective:'hello'})).status).toBe(409);
 busy.mockRejectedValue(new Error('private system detail'));
 expect((await call('a',api,{objective:'hello'})).status).toBe(503);
 expect(invoke).not.toHaveBeenCalled();
});
it('owns traces through restart; isolates members and persists quota and the start rate',async()=>{
 const {call,invoke,start}=await setup();
 const response=await call('a',api,{objective:'hello'});
 expect(response.status).toBe(202);
 expect(await response.json()).toEqual({run_id:id});
 expect(invoke).toHaveBeenCalledWith(expect.objectContaining({capability:'echo.fusion.maximalist.start',params:expect.objectContaining({objective:'hello',budget:expect.objectContaining({max_cost_usd:3})})}),expect.anything());
 expect(Object.keys(invoke.mock.calls[0][0].params).sort()).toEqual(['budget','idempotency_key','objective']);
 const again=await start();
 expect((await again('a',api,{objective:'again'})).status).toBe(429);
 expect((await (await start(1,['member']))('m',api,{objective:'again'})).status).toBe(429);
 expect(invoke).toHaveBeenCalledTimes(1);
 expect((await (await again('m')).json()).runs).toEqual([]);
 expect((await (await again('a')).json()).runs.map((r:{run_id:string})=>r.run_id)).toEqual([id]);
 for(const suffix of ['','/events'])expect((await again('m',api+'/'+id+suffix)).status).toBe(404);
 expect((await again('a',api+'/'+other)).status).toBe(404);
 expect((await (await again('a',api+'/'+id)).json()).run_id).toBe(id);
 expect(await (await again('a',api+'/'+id+'/events')).text()).toContain('event: trace');
});
it('disables the direct worker paths on hosted HUD installations',async()=>{
 const {call,invoke}=await setup();
 expect((await call('a','/api/prime/swarm/run',{objective:'hello'})).status).toBe(409);
 expect((await call('a','/api/prime/swarm/runs/'+id)).status).toBe(409);
 expect(invoke).not.toHaveBeenCalled();
});
it('reserves capacity for other traffic when several live streams are open',async()=>{
 const {call,stream}=await setup();
 await call('a',api,{objective:'one'});
 stream.hold=true;
 const open:Response[]=[];
 try{
  for(let i=0;i<3;i++)open.push(await call('a',api+'/'+id+'/events'));
  expect(open.map(r=>r.status)).toEqual([200,200,200]);
  const extra=await call('a',api+'/'+id+'/events');open.push(extra);
  expect(extra.status).toBe(429);
  expect((await call('a',api+'/'+id)).status).toBe(200);
 }finally{await Promise.all(open.map(r=>r.body?.cancel()));}
});
it('reserves before concurrent dispatch and does not leak ambiguous gate errors',async()=>{
 const {call,invoke}=await setup();
 invoke.mockRejectedValue(new Error('private system detail'));
 const results=await Promise.all([call('a',api,{objective:'one'}),call('a',api,{objective:'two'})]);
 expect(results.map(r=>r.status).sort()).toEqual([429,502]);
 expect(invoke).toHaveBeenCalledTimes(1);
 for(const r of results)expect(await r.text()).not.toContain('private system detail');
});
it('asks the trace service only for runs the caller owns',async()=>{
 const {call,seen}=await setup();
 expect((await call('a',api,{objective:'hello'})).status).toBe(202);
 expect((await (await call('a')).json()).runs.map((r:{run_id:string})=>r.run_id)).toEqual([id]);
 expect(seen.filter(u=>u.startsWith('/runs')&&!u.startsWith('/runs/'))).toEqual(['/runs?ids='+id]);
});
it('keeps a paid run when the ledger is locked as the gate answers, then folds the receipt in',async()=>{
 const {call,invoke,start,directory}=await setup();
 const lock=join(directory,'hud-ledger.json.lock'),receipts=()=>readdirSync(directory).filter(n=>n.startsWith('hud-receipt-'));
 invoke.mockImplementationOnce(async()=>{writeFileSync(lock,'');return {status_code:202,body:{run_id:id.slice(4)}};});
 const response=await call('a',api,{objective:'hello'});
 expect(response.status).toBe(202);
 expect(await response.json()).toEqual({run_id:id});
 rmSync(lock);
 expect(receipts()).toHaveLength(1);
 expect((await (await call('a')).json()).runs.map((r:{run_id:string})=>r.run_id)).toEqual([id]);
 expect((await call('a',api+'/'+id)).status).toBe(200);
 expect((await call('m',api+'/'+id)).status).toBe(404);
 invoke.mockImplementationOnce(async()=>({status_code:202,body:{run_id:other.slice(4)}}));
 expect((await (await start(2,['owner','member']))('m',api,{objective:'second'})).status).toBe(202);
 expect(receipts()).toEqual([]);
 const ledger=JSON.parse(readFileSync(join(directory,'hud-ledger.json'),'utf8')) as {run:string|null;outcome:string}[];
 expect(ledger.map(r=>[r.run,r.outcome])).toEqual([[id,'accepted'],[other,'accepted']]);
});
it.skipIf(process.platform==='win32')('refuses a HUD directory or ledger that another account could rewrite',async()=>{
 const {call,directory}=await setup();
 expect((await call('a',api,{objective:'hello'})).status).toBe(202);
 const ledger=join(directory,'hud-ledger.json');
 chmodSync(ledger,0o666);
 expect((await call('a')).status).toBe(503);
 chmodSync(ledger,0o600);
 expect((await call('a')).status).toBe(200);
 renameSync(ledger,ledger+'.real');symlinkSync(ledger+'.real',ledger);
 expect((await call('a')).status).toBe(503);
 const shared=mkdtempSync(join(tmpdir(),'prime-hud-shared-'));
 cleanup.push(()=>rmSync(shared,{recursive:true,force:true}));
 chmodSync(shared,0o777);
 await expect(openSwarmHud({directory:shared,roles:['owner'],traceUrl:'http://127.0.0.1:9',traceToken:'x'.repeat(38),dailyLimit:1,rateSeconds:120}))
  .rejects.toThrow(/private directory/);
});
