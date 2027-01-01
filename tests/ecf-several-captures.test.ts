import {describe,it,expect,vi} from 'vitest';
import {
 ContinuityClient,type ContinuityInvoker,type PrimeCapturePayload,
} from '../src/code/continuity.js';
import {EcfTools} from '../src/code/tools/ecf.js';
import {hash} from '../src/code/workspace.js';
import {PrimeAutonomyHooks} from '../src/prime/autonomy-hooks.js';
import type {TurnResult} from '../src/code/agent.js';

const service='echo-continuity-fabric-mcp';
const envelope=(result:unknown)=>({ok:true,sdk_result:{status:'ok',result:{
 status_code:200,body:{ok:true,service,result},
}}});
const ctx={owner:true,prompt:'Record both items',sessionId:'session-1'};
const turn:TurnResult={
 mode:'read-only',sessionId:ctx.sessionId,status:'completed',
 answer:'Decision: use the existing broker.',pending:0,
 answerVerification:'unverified_model_text',evidence:[],
};
const lost={kind:'decision',content:'This item is lost on the way'};
const kept={kind:'task',content:'This item is kept'};
const slow={kind:'note',content:'This item is slow'};

/** Stores each capture under its own receipt; a lost item gets no reply, a slow one waits. */
function fixture(){
 const events=new Map<string,Record<string,unknown>>();
 let release:()=>void=()=>{};
 const gate=new Promise<void>(resolve=>{release=resolve;});
 const invoke=vi.fn<ContinuityInvoker>(async request=>{
  if(request.capability==='echo.continuity.prepare')return envelope({ready:true,context:'Echo'});
  if(request.capability==='echo.continuity.recall'){
   const event=events.get((request.params as {query:string}).query);
   return envelope({events:event?[event]:[]});
  }
  const payload=request.params as PrimeCapturePayload;
  if(payload.detail===lost.content)throw new Error('Connection lost');
  const number=events.size+1,id='evt_'+number,text=payload.title+'\n'+payload.detail;
  events.set(id,{id,content_sha256:hash(text),content_text:text});
  if(payload.detail===slow.content)await gate;
  return envelope({
   id:'capture_'+number,eventId:id,kind:payload.kind,requestId:payload.requestId,
   saved:true,verified:true,duplicate:false,contentSha256:hash(text),
  });
 });
 const tools=new EcfTools(new ContinuityClient(invoke)),hooks=new PrimeAutonomyHooks(tools);
 const sent=()=>invoke.mock.calls.filter(c=>c[0].capability==='echo.continuity.capture').length;
 return {tools,hooks,sent,release:()=>release()};
}

describe('several explicit captures in one turn',()=>{
 it('reports an unconfirmed capture that is followed by a verified one',async()=>{
  const f=fixture();await f.hooks.before(ctx);
  await f.tools.capture(lost,ctx);await f.tools.capture(kept,ctx);
  const after=await f.hooks.after(ctx,turn,[]);
  expect(after.map(a=>a.state)).toEqual(['uncertain','verified']);
  expect(after[0].message).toMatch(/No verified save/);expect(after[0]).not.toHaveProperty('receiptId');
  expect(after[1].message).toMatch(/read back and verified/);expect(after[1].receiptId).toBe('capture_1');
  expect(f.sent()).toBe(2);
 });
 it('keeps the verified receipt when a later capture is unconfirmed',async()=>{
  const f=fixture();await f.hooks.before(ctx);
  await f.tools.capture(kept,ctx);await f.tools.capture(lost,ctx);
  const after=await f.hooks.after(ctx,turn,[]);
  expect(after.map(a=>a.state)).toEqual(['verified','uncertain']);
  expect(after[0].receiptId).toBe('capture_1');expect(after[1]).not.toHaveProperty('receiptId');
  expect(f.sent()).toBe(2);
 });
 it('keeps call order when an earlier capture finishes last',async()=>{
  const f=fixture();await f.hooks.before(ctx);
  const first=f.tools.capture(slow,ctx);await f.tools.capture(lost,ctx);
  f.release();await first;
  const after=await f.hooks.after(ctx,turn,[]);
  expect(after.map(a=>a.state)).toEqual(['verified','uncertain']);
 });
 it('starts every turn without the captures of the one before',async()=>{
  const f=fixture();await f.hooks.before(ctx);
  await f.tools.capture(lost,ctx);const late=f.tools.capture(slow,ctx);
  await f.hooks.before(ctx);f.release();await late;
  await f.tools.capture(kept,ctx);
  const after=await f.hooks.after(ctx,turn,[]);
  expect(after).toHaveLength(1);expect(after[0]).toMatchObject({state:'verified'});
  expect(after[0].receiptId).toBe('capture_2');
  await f.hooks.before(ctx);
  expect(await f.hooks.after(ctx,{...turn,answer:'Inspected the code.'},[])).toEqual([]);
 });
 it('keeps the earlier captures of a turn when the store of turns is full',async()=>{
  const tools=new EcfTools(new ContinuityClient()),hooks=new PrimeAutonomyHooks(tools);
  await tools.capture(lost,ctx);
  for(let n=1;n<1000;n++)await tools.capture(kept,{...ctx,prompt:'Other turn '+n});
  await tools.capture(kept,ctx);
  expect(await hooks.after(ctx,turn,[])).toHaveLength(2);
 });
});
