import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readdirSync,readFileSync,renameSync,unlinkSync,writeFileSync,type Stats} from 'node:fs';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {isAbsolute,join} from 'node:path';
import {object,unwrap,type SdkBroker} from './hub.js';
import {WorkspaceHttpError,type WorkspaceBridge} from './workspace.js';

type Member=Awaited<ReturnType<WorkspaceBridge['requireApproved']>>;
export interface HudConfig {
 directory:string; roles:string[]; traceUrl:string; traceToken:string; dailyLimit:number; rateSeconds:number;
 busy?:()=>Promise<boolean>;
}
const memberKey=(uid:string)=>createHash('sha256').update(uid).digest('hex');
const validId=/^run_[a-f0-9]{32}$/;
const receiptName=/^hud-receipt-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
function deny(status:number,message:string):never{throw new WorkspaceHttpError(status,message);}
function certificationBusy():Promise<boolean>{
 return new Promise((resolve,reject)=>{
  execFile('/usr/bin/systemctl',['is-active','echo-swarm-recert.service'],{timeout:2500,maxBuffer:1024},(err,out)=>{
   const state=out.trim();
   if(!err&&state==='active')resolve(true);
   else if(err?.code===3&&state==='inactive')resolve(false);
   else if(['activating','deactivating','reloading','refreshing'].includes(state))resolve(true);
   else reject(new Error('Unknown certification state'));
  });
 });
}
export function hudEnvironment():HudConfig|undefined{
 const env=process.env;
 if(!env.ECHO_SWARM_HUD_DIR)return;
 return {directory:env.ECHO_SWARM_HUD_DIR,roles:(env.ECHO_SWARM_START_ROLES??'').split(',').map(s=>s.trim()).filter(Boolean),
  traceUrl:env.ECHO_SWARM_TRACE_URL??'',traceToken:env.ECHO_SWARM_TRACE_TOKEN??'',
  dailyLimit:Number(env.ECHO_SWARM_DAILY_RUNS??0),rateSeconds:Number(env.ECHO_SWARM_RATE_SECONDS??120)};
}
export async function openSwarmHud(config:HudConfig){
 if(!isAbsolute(config.directory)||!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(config.traceUrl)||
   !/^[!-~]{32,256}$/.test(config.traceToken)||!Number.isSafeInteger(config.dailyLimit)||config.dailyLimit<0||
   !Number.isSafeInteger(config.rateSeconds)||config.rateSeconds<1||config.rateSeconds>86400)throw new Error('Invalid Swarm HUD settings');
 mkdirSync(config.directory,{recursive:true,mode:0o700});
 const directory=lstatSync(config.directory);
 if(directory.isSymbolicLink()||!privateEntry(directory,'directory'))throw new Error('Swarm HUD directory must be a private directory owned by this service');
 return new SwarmHud(config);
}
/** The ledger is the only proof of run ownership: another local account must not be able to plant or rewrite it. */
function privateEntry(info:Stats,kind:'directory'|'file'){
 if(kind==='directory'?!info.isDirectory():!info.isFile())return false;
 if(process.platform==='win32'||!process.getuid)return true; // no POSIX owner or mode bits
 return info.uid===process.getuid()&&(info.mode&0o077)===0&&(kind==='directory'||info.nlink===1);
}
function readPrivate(file:string,limit:number){
 const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  const info=fstatSync(fd);
  if(!privateEntry(info,'file')||info.size>limit)throw new Error('Unsafe Swarm record');
  return readFileSync(fd,'utf8');
 }finally{closeSync(fd);}
}
function syncDirectory(directory:string){
 if(process.platform==='win32')return;
 const fd=openSync(directory,'r');
 try{fsyncSync(fd);}finally{closeSync(fd);}
}
async function readJson(response:Response,limit:number){
 if(!response.ok||!response.headers.get('content-type')?.startsWith('application/json')||!response.body){
  await response.body?.cancel();throw new Error('Missing JSON');
 }
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];
 let size=0;
 try{
  for(;;){
   const {value,done}=await reader.read();if(done)break;
   size+=value.byteLength;if(size>limit)throw new Error('Size limit');
   chunks.push(value);
  }
  return object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
 }finally{await reader.cancel().catch(()=>{});}
}
async function certificate(signal:AbortSignal){
 const data=await readJson(await fetch('http://127.0.0.1:8365/api/certificate',{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(4000)])}),65536);
 const status=typeof data.status==='string'&&/^[\w -]{1,64}$/.test(data.status)?data.status:'unknown';
 const releaseSha=typeof data.releaseSha==='string'&&/^[0-9a-f]{7,64}$/.test(data.releaseSha)?data.releaseSha:null;
 const verificationUrl=typeof data.verificationUrl==='string'&&/^https:\/\/(?:cert|tracker-cp)\.echo-op\.com\/(?:\?certification=|v1\/certifications\/)cert_[a-f0-9]+(?:\/verdict\/verify)?$/.test(data.verificationUrl)?data.verificationUrl:null;
 const publicLink=typeof data.verificationUrl==='string'&&/^https:\/\/cert\.echo-op\.com\/v1\/public\/verifications\/verify_[A-Za-z0-9_-]{1,200}$/.test(data.verificationUrl)?data.verificationUrl:null;
 return {status,releaseSha,verificationUrl:verificationUrl??publicLink};
}
type Attempt={request:string;member:string;at:number;run:string|null;outcome:'reserved'|'imported'|'accepted'|'unknown'};
class SwarmHud{
 private file:string;
 constructor(private config:HudConfig){this.file=join(config.directory,'hud-ledger.json');}
 close(){/* No open handles between transactions. */}
 private read():Attempt[]{return this.load().rows;}
 /** Ledger rows with pending receipts applied in memory; `settled` lists receipt files a successful write may remove. */
 private load():{rows:Attempt[];settled:string[]}{
  let rows:Attempt[]=[];
  try{
   rows=JSON.parse(readPrivate(this.file,16_777_216));
   if(!Array.isArray(rows)||!rows.every(a=>a&&typeof a.request==='string'&&typeof a.member==='string'&&
     Number.isSafeInteger(a.at)&&['accepted','reserved','imported','unknown'].includes(a.outcome)&&
     (a.run===null||validId.test(a.run))))throw new Error('Invalid ledger');
  }catch(e){
   if((e as NodeJS.ErrnoException).code!=='ENOENT')deny(503,'Swarm ledger unavailable');
  }
  return {rows,settled:this.receipts(rows)};
 }
 /** A run the gate accepted while the ledger was locked: owned by its reserved request, never by anyone else. */
 private receipts(rows:Attempt[]){
  const settled:string[]=[];
  let names:string[]=[];
  try{names=readdirSync(this.config.directory).filter(n=>receiptName.test(n)).sort();}
  catch{deny(503,'Swarm ledger unavailable');}
  for(const name of names){
   const path=join(this.config.directory,name);
   try{
    const receipt=JSON.parse(readPrivate(path,4096));
    const row=rows.find(a=>a.request===receipt.request);
    if(receiptName.exec(name)![1]!==receipt.request||!validId.test(receipt.run)||!row)continue;
    if(row.outcome==='accepted'&&row.run===receipt.run){settled.push(path);continue;}
    if(row.outcome!=='reserved'||rows.some(a=>a.run===receipt.run))continue;
    row.run=receipt.run;row.outcome='accepted';settled.push(path);
   }catch{/* Unsafe or unreadable receipt: left in place for operator review. */}
  }
  return settled;
 }
 // Production Prime runs Node 20. Keep the complete audit and ownership index together.
 // One exclusive writer across processes; an abandoned lock blocks starts pending operator review.
 private update(change:(rows:Attempt[])=>void){
  const lock=this.file+'.lock',next=this.file+'.'+randomUUID();
  let guard:number;
  try{guard=openSync(lock,'wx',0o600);}catch{deny(503,'Swarm ledger is locked');}
  try{
   const {rows,settled}=this.load();change(rows);
   const data=JSON.stringify(rows);
   if(Buffer.byteLength(data)>16_777_216)deny(503,'Swarm ledger maintenance required');
   const fd=openSync(next,'wx',0o600);
   try{writeFileSync(fd,data);fsyncSync(fd);}finally{closeSync(fd);}
   renameSync(next,this.file);
   syncDirectory(this.config.directory);
   for(const path of settled){try{unlinkSync(path);}catch{/* Already folded in. */}}
  }finally{closeSync(guard);unlinkSync(lock);}
 }
 private saveReceipt(request:string,run:string){
  const path=join(this.config.directory,'hud-receipt-'+request+'.json'),next=path+'.'+randomUUID();
  const fd=openSync(next,'wx',0o600);
  try{writeFileSync(fd,JSON.stringify({request,run}));fsyncSync(fd);}finally{closeSync(fd);}
  renameSync(next,path);
  syncDirectory(this.config.directory);
 }
 /** Record a run the gate accepted. A busy ledger must never turn a paid run into an unowned one. */
 private accept(request:string,run:string){
  try{this.finish(request,run);return;}
  catch(e){
   if(!(e instanceof WorkspaceHttpError)){
    try{this.finish(request,null);}catch{/* The reservation stays charged either way. */}
    deny(502,'Swarm submission could not be verified. Do not resubmit automatically.');
   }
  }
  try{this.saveReceipt(request,run);}
  catch{deny(503,'Swarm run '+run+' started, but its receipt could not be recorded. Do not resubmit.');}
 }
 /** Offline migration only. No HTTP route grants access, including to the site owner. */
 grant(uid:string,run:string){
  if(!uid||!validId.test(run))throw new Error('Invalid historical grant');
  this.update(rows=>{
   if(rows.some(r=>r.run===run))throw new Error('Run already owned');
   rows.push({request:randomUUID(),member:memberKey(uid),at:Date.now(),run,outcome:'imported'});
  });
 }
 private eligible(member:Member){
  const role=member.session.user?.role;
  return this.config.dailyLimit>0&&!!role&&this.config.roles.includes(role)&&(role!=='owner'||member.ownerAccess);
 }
 private reserve(key:string){
  const request=randomUUID(),now=Date.now();
  this.update(rows=>{
   const charged=rows.filter(r=>r.outcome!=='imported');
   if(charged.filter(r=>r.at>=Math.floor(now/86400000)*86400000).length>=this.config.dailyLimit)deny(429,'Daily Swarm run budget reached');
   if(charged.some(r=>r.member===key&&r.at>now-this.config.rateSeconds*1000))deny(429,'Please wait before starting another run');
   rows.push({request,member:key,at:now,run:null,outcome:'reserved'});
  });
  return request;
 }
 private finish(request:string,run:string|null){
  this.update(rows=>{
   const row=rows.find(r=>r.request===request);
   if(!row||row.outcome!=='reserved'||(run&&rows.some(r=>r.run===run)))throw new Error('Conflicting Swarm receipt');
   row.run=run;row.outcome=run?'accepted':'unknown';
  });
 }
 private async busy(){
  try{return await (this.config.busy??certificationBusy)();}
  catch{deny(503,'Cannot verify Swarm certification state');}
 }
 private async start(member:Member,input:Record<string,unknown>,sdk:SdkBroker|undefined,signal:AbortSignal){
  if(!this.eligible(member))deny(403,'Swarm start authority required');
  if(Object.keys(input).length!==1||typeof input.objective!=='string'||!input.objective.trim()||input.objective.length>12000)deny(400,'Provide one question of up to 12,000 characters');
  if(!sdk)deny(503,'Swarm gate unavailable');
  if(await this.busy())deny(409,'Swarm busy: certification in progress');
  signal.throwIfAborted();
  const request=this.reserve(memberKey(member.uid));
  let run='';
  try{
   const args={objective:input.objective.trim(),budget:{max_cost_usd:3,max_calls:80,max_wall_s:1800},idempotency_key:request};
   const result=object(unwrap(await sdk.invoke({capability:'echo.fusion.maximalist.start',params:args,
    reason:'Approved Prime Swarm question',idempotency_key:request},{timeoutMs:30000})));
   const raw=result.run_id;
   if(typeof raw!=='string')throw new Error('Missing run');
   run=raw.startsWith('run_')?raw:'run_'+raw;
   if(!validId.test(run))throw new Error('Invalid run');
  }catch{
   // A timeout may still have incurred a charge. Never refund or replay an uncertain submission.
   this.finish(request,null);
   deny(502,'Swarm submission could not be verified. Do not resubmit automatically.');
  }
  this.accept(request,run);
  return {run_id:run};
 }
 private trace(path:string,signal:AbortSignal,events=false){
  return fetch(this.config.traceUrl+path,{redirect:'error',cache:'no-store',credentials:'omit',
   headers:{authorization:'Bearer '+this.config.traceToken,accept:events?'text/event-stream':'application/json'},
   signal:AbortSignal.any([signal,AbortSignal.timeout(events?910000:10000)])});
 }
 private async stream(run:string,req:IncomingMessage,res:ServerResponse,workspace:WorkspaceBridge,uid:string,signal:AbortSignal){
  const response=await this.trace('/runs/'+run+'/events',signal,true);
  if(!response.ok||!response.body||!response.headers.get('content-type')?.startsWith('text/event-stream')){
   await response.body?.cancel();deny(502,'Swarm stream unavailable');
  }
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let checked=Date.now(),pending='';
  try{
   res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
   res.flushHeaders();
   for(;;){
    const chunk=await reader.read();
    if(chunk.done)break;
    if(Date.now()-checked>=10000){
     if((await workspace.requireApproved(req,signal)).uid!==uid)break;
     checked=Date.now();
    }
    pending+=decoder.decode(chunk.value,{stream:true});
    if(pending.length>16_777_216)throw new Error('Stream limit');
    let end:number;
    while((end=pending.indexOf('\n\n'))>=0){
     const frame=pending.slice(0,end);pending=pending.slice(end+2);
     let output=': keepalive\n\n';
     if(!frame.startsWith(':')){
      const data=frame.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5)).join('\n');
      const snapshot=object(JSON.parse(data));
      if(snapshot.run_id!==run)throw new Error('Trace mismatch');
      output='event: trace\ndata: '+JSON.stringify(snapshot)+'\n\n';
     }
     if(!res.write(output))await once(res,'drain',{signal});
    }
   }
   res.end();
  }finally{await reader.cancel().catch(()=>{});}
 }
 async handle(req:IncomingMessage,res:ServerResponse,path:string,workspace:WorkspaceBridge,member:Member,
    signal:AbortSignal,send:(status:number,data:unknown)=>void,read:()=>Promise<Record<string,unknown>>,sdk?:SdkBroker){
  const key=memberKey(member.uid);
  try{
   if(req.method==='GET'&&path==='/certificate'){send(200,await certificate(signal));return;}
   if(path==='/runs'&&req.method==='POST'){
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))deny(415,'JSON required');
    const input=await read().catch(()=>deny(400,'Invalid Swarm question'));
    send(202,await this.start(member,input,sdk,signal));return;
   }
   if(req.method!=='GET')deny(405,'Method not allowed');
   if(path==='/runs'){
    // Ask the trace service for the caller's newest owned runs only; it never opens unrelated run files.
    const owned=[...new Set(this.read().filter(a=>a.member===key&&a.run).map(a=>a.run as string))].slice(-512),ids=new Set(owned);
    const list=owned.length?await readJson(await this.trace('/runs?ids='+owned.join(','),signal),4_194_304):{runs:[]};
    if(!Array.isArray(list.runs))deny(502,'Swarm history unavailable');
    const runs=list.runs.map(object).filter(r=>ids.has(r.run_id as string)).map(({run_id,status,done,created_at,updated_at})=>({run_id,status,done,created_at,updated_at}));
    const state=await this.busy().catch(()=>null);
    send(200,{runs,canStart:!!sdk&&this.eligible(member)&&state===false,busy:state===true,
      ...(state===null?{reason:'Cannot verify Swarm certification state'}:{})});return;
   }
   const match=/^\/runs\/(run_[a-f0-9]{32})(\/events)?$/.exec(path);
   if(!match||!this.read().some(a=>a.member===key&&a.run===match[1]))deny(404,'Run not found');
   if(match[2]){await this.stream(match[1],req,res,workspace,member.uid,signal);return;}
   const trace=await readJson(await this.trace(path,signal),16_777_216);
   if(trace.run_id!==match[1])deny(502,'Swarm trace unavailable');
   send(200,trace);
  }catch(e){
   if(e instanceof WorkspaceHttpError)throw e;
   deny(502,'Swarm service unavailable');
  }
 }
}
