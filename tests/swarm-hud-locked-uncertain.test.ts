import {afterEach,expect,it,vi} from 'vitest';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openSwarmHud} from '../src/prime/swarm-hud.js';

const cleanup:Array<()=>void>=[];
afterEach(()=>{for(const f of cleanup.splice(0).reverse())f();});
const id='run_'+'a'.repeat(32),secret='private system detail',held='held by another process';
async function setup(){
 const directory=mkdtempSync(join(tmpdir(),'prime-hud-uncertain-'));
 cleanup.push(()=>rmSync(directory,{recursive:true,force:true}));
 const ledger=join(directory,'hud-ledger.json'),lock=ledger+'.lock';
 const hud=await openSwarmHud({directory,roles:['owner'],traceUrl:'http://127.0.0.1:9',
  traceToken:'x'.repeat(38),dailyLimit:5,rateSeconds:120,busy:async()=>false});
 const invoke=vi.fn(async():Promise<unknown>=>({status_code:202,body:{run_id:id.slice(4)}}));
 const send=vi.fn();
 const req={method:'POST',headers:{'content-type':'application/json'}};
 const member={uid:'a',session:{user:{role:'owner'}},ownerAccess:true};
 const start=()=>hud.handle(req as never,{} as never,'/runs',{} as never,member as never,
  new AbortController().signal,send,async()=>({objective:'hello'}),
  {invoke,read:vi.fn(),search:vi.fn()} as never);
 /** The error a refused start rejects with. */
 const refused=async()=>{
  const error=await start().then(()=>undefined,(e:unknown)=>e);
  expect(error).toBeInstanceOf(Error);
  return error as Error&{status:number};
 };
 const outcomes=()=>(JSON.parse(readFileSync(ledger,'utf8')) as {outcome:string}[])
  .map(r=>r.outcome);
 return {lock,invoke,send,start,refused,outcomes};
}
const answers:Array<[string,()=>unknown]>=[
 ['throws',()=>{throw new Error(secret);}],
 ['gives no run id',()=>({status_code:202,body:{accepted:true}})],
 ['gives an invalid run id',()=>({status_code:202,body:{run_id:'nope'}})],
];
it.each(answers)('warns against resubmitting when the gate %s and the ledger is locked',
 async(_name,answer)=>{
  const {lock,invoke,send,refused,outcomes}=await setup();
  invoke.mockImplementationOnce(async()=>{writeFileSync(lock,held);return answer();});
  const error=await refused();
  expect(error.status).toBe(502);
  expect(error.message).toContain('Do not resubmit');
  expect(error.message).not.toContain(secret);
  expect(readFileSync(lock,'utf8')).toBe(held);
  expect(outcomes()).toEqual(['reserved']);
  rmSync(lock);
  expect((await refused()).status).toBe(429);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
 });
it.each(answers)('marks the reservation unknown when the gate %s and the ledger is free',
 async(_name,answer)=>{
  const {lock,invoke,refused,outcomes}=await setup();
  invoke.mockImplementationOnce(async()=>answer());
  const error=await refused();
  expect(error.status).toBe(502);
  expect(error.message).not.toContain(secret);
  expect(outcomes()).toEqual(['unknown']);
  expect(existsSync(lock)).toBe(false);
 });
it('still reports a locked ledger when nothing was submitted',async()=>{
 const {lock,invoke,refused}=await setup();
 writeFileSync(lock,held);
 expect((await refused()).status).toBe(503);
 expect(invoke).not.toHaveBeenCalled();
 expect(readFileSync(lock,'utf8')).toBe(held);
});
it('still answers a successful start with its run id',async()=>{
 const {send,start,outcomes}=await setup();
 await start();
 expect(send).toHaveBeenCalledWith(202,{run_id:id});
 expect(outcomes()).toEqual(['accepted']);
});
