import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { record } from './tools/util.js';

interface ActiveOrder {
  id: string;
  project: string;
  state: 'open' | 'asks' | 'needs a look';
}
export type FinisherView =
  | { ok:true; agents:number; busy:number; available:number; asks:number; total:number; active:ActiveOrder[] }
  | { ok:false; reason:string };

const program = '/home/forge/.local/bin/finisher';
const byteLimit = 512 * 1024;
const orderId = /^(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-(?:[01]\d|2[0-3])[0-5]\d[0-5]\d-[a-f0-9]{4}$/;
const projectName=/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const unavailable = 'Finisher activity could not be verified. Existing work may still be active.';

/** Only the three machine-readable queries. No paths from the workspace, no
 * shell, no operator text in argv, and no raw logs or order bodies returned. */
function read(verb:'status'|'orders'|'asks', signal:AbortSignal):Promise<unknown> {
  return new Promise((resolve,reject)=>{
    if (signal.aborted) return reject(new Error(unavailable));
    const windows=process.platform==='win32';
    const system=process.env.SystemRoot || 'C:\\Windows';
    const home=homedir();
    const command=windows ? join(system,'System32','OpenSSH','ssh.exe') : program;
    const args=windows ? ['-T','-a','-x','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
      '-o','ClearAllForwardings=yes','-o','ConnectTimeout=6','forge',program,verb,'--json'] : [verb,'--json'];
    const env:NodeJS.ProcessEnv=windows
      ? {SystemRoot:system,ProgramData:process.env.ProgramData,PATH:join(system,'System32'),USERPROFILE:home}
      : {PATH:'/usr/bin:/bin',HOME:home,LANG:'C.UTF-8'};
    const child=spawn(command,args,{cwd:home,env,windowsHide:true,shell:false,detached:!windows,stdio:['ignore','pipe','ignore']});
    let finished=false,size=0;
    const chunks:Buffer[]=[];
    const stop=()=>{
      if (finished) return;
      finished=true;
      signal.removeEventListener('abort',stop);
      chunks.length=0;
      child.stdout.destroy();
      if (child.pid && child.exitCode===null && child.signalCode===null) {
        try {
          if (windows) child.kill('SIGKILL');
          else process.kill(-child.pid,'SIGKILL');
        } catch { /* A read can already have exited. Never terminate an order. */ }
      }
      child.unref();
      reject(new Error(unavailable));
    };
    child.once('error',stop);
    child.stdout.on('error',stop);
    child.stdout.on('data',(chunk:Buffer)=>{
      if (finished) return;
      size+=chunk.length;
      if (size>(verb==='orders'?8*byteLimit:byteLimit)) return stop();
      chunks.push(chunk);
    });
    child.once('close',code=>{
      if (finished) return;
      if (code!==0 || signal.aborted) return stop();
      try {
        const parsed:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
        finished=true;
        signal.removeEventListener('abort',stop);
        resolve(parsed);
      } catch { stop(); }
    });
    signal.addEventListener('abort',stop,{once:true});
    if (signal.aborted) stop();
  });
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error(unavailable);
}

function snapshot(rawStatus:unknown, orders:unknown, asks:unknown):FinisherView {
  const status=record(rawStatus), {agents,builders,finisher}=status;
  check(typeof agents==='number' && Number.isInteger(agents) && agents>=1 && agents<=4);
  check(finisher===null || typeof finisher==='string');
  check(Array.isArray(builders) && builders.length<=64);
  check(Array.isArray(status.orders) && status.orders.length<=64);
  check(Array.isArray(orders) && orders.length<=8192 && Array.isArray(asks) && asks.length<=256);
  const lanes=new Set<number>();
  for (const raw of builders) {
    const {lane,state}=record(raw);
    check(typeof lane==='number' && Number.isSafeInteger(lane) && lane>0);
    check(state==='building' || state==='review');
    lanes.add(lane);
  }
  // The primary controller and the builder report can both name lane one.
  if (finisher?.trim()) lanes.add(1);

  const live=new Map<string,string>(), seen=new Set<string>(), active:ActiveOrder[]=[];
  for (const raw of status.orders) {
    const {id,state}=record(raw);
    check(typeof id==='string' && orderId.test(id) && !live.has(id) && typeof state==='string');
    live.set(id,state);
  }
  const questions=new Set<string>();
  for (const pair of asks) {
    // A product goal can ask a question independently of the terminal queue.
    check(Array.isArray(pair) && pair.length===2 && pair.every(v=>typeof v==='string' && v.trim()));
    check(!questions.has(pair[0]));
    questions.add(pair[0]);
  }
  for (const raw of orders) {
    const {id,kind,project,state}=record(raw);
    check(kind==='order' && typeof id==='string' && orderId.test(id) && !seen.has(id));
    check(typeof project==='string' && projectName.test(project));
    seen.add(id);
    if (state==='open' || state==='asks' || state==='needs a look') {
      check(live.get(id)===state);
      active.push({id,project,state});
    } else check(state==='done' || state==='not code' || state==='dropped');
    check((state==='asks')===questions.has(id));
  }
  check(active.length===live.size);
  for (const key of questions) if (orderId.test(key)) check(seen.has(key));
  return {ok:true,agents,busy:lanes.size,available:Math.max(0,agents-lanes.size),
    asks:questions.size,total:orders.length,active};
}

/** A snapshot, never a reservation or permission to issue another order. */
export async function planFinisher(signal?:AbortSignal):Promise<FinisherView> {
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  const timer=setTimeout(cancel,15000);
  signal?.addEventListener('abort',cancel,{once:true});
  try {
    if (signal?.aborted) cancel();
    const [status,orders,asks]=await Promise.all([
      read('status',controller.signal),read('orders',controller.signal),read('asks',controller.signal),
    ]);
    check(!controller.signal.aborted);
    return snapshot(status,orders,asks);
  } catch {
    cancel();
    return {ok:false,reason:signal?.aborted ? 'Finisher read cancelled. Existing orders are unchanged.' : unavailable};
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',cancel);
  }
}
