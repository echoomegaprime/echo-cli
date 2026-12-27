import {describe, expect, it, vi} from 'vitest';
import type {Capability} from '../src/prime/hub.js';
import {MediaRouter} from '../src/prime/media.js';

const RED='echo.media.image_generate',GREEN='echo.image.generate';
const catalog=():Capability[]=>[RED,GREEN].map(id=>(
 {id,registered:true,health:'green',category:'image',description:'generator'}));
const input={text:'a fox image',mode:'image',classifier:false};
const record=(id:string)=>(
 {registration_state:'registered',health_status:id===RED?'red':'green'});
const never=()=>new Promise<unknown>(()=>{});

/** Starts a route, waits until both checks are running and the answered ones settled, then aborts. */
async function abortDuringChecks(router:MediaRouter,read:ReturnType<typeof vi.fn>){
 const abort=new AbortController();
 const settled=router.route(input,abort.signal).then(()=>undefined,()=>undefined);
 await vi.waitFor(()=>expect(read).toHaveBeenCalledTimes(2));
 await new Promise(resolve=>setImmediate(resolve));
 abort.abort();
 await settled;
}

describe('cancelled media health checks',()=>{
 it('keeps nothing from unfinished checks, so the next route reads the live records',async()=>{
  let hang=true;
  const read=vi.fn((id:string):Promise<unknown>=>hang?never():Promise.resolve(record(id)));
  const router=new MediaRouter({catalog,read,now:()=>0});
  await abortDuringChecks(router,read);
  hang=false;
  const next=await router.route(input);
  expect(read).toHaveBeenCalledTimes(4);
  expect(next.probe.source).toBe('live');
  expect(next.picked).toMatchObject({id:GREEN,health:'green'});
  expect(next.excluded.map(c=>c.id)).toContain(RED);
 });

 it('still reuses a check that finished before the cancellation',async()=>{
  let hang=true;
  const read=vi.fn((id:string):Promise<unknown>=>
   hang&&id===RED?never():Promise.resolve(record(id)));
  const router=new MediaRouter({catalog,read,now:()=>0});
  await abortDuringChecks(router,read);
  hang=false;
  const next=await router.route(input);
  expect(read.mock.calls.slice(2)).toEqual([[RED]]);
  expect(next.probe.source).toBe('mixed');
  expect(next.picked).toMatchObject({id:GREEN,health:'green'});
  expect(next.excluded.map(c=>c.id)).toContain(RED);
 });

 it('counts a failure without cancellation as unknown and reuses it for 60 seconds',async()=>{
  let now=0;
  const read=vi.fn(async(_id:string):Promise<unknown>=>{throw new Error('down');});
  const router=new MediaRouter({catalog,read,now:()=>now});
  const first=await router.route(input,new AbortController().signal);
  expect(first.picked).toMatchObject({health:'unknown'});
  now=59000;
  expect((await router.route(input)).probe.source).toBe('cached');
  expect(read).toHaveBeenCalledTimes(2);
  now=60000;
  expect((await router.route(input)).probe.source).toBe('live');
  expect(read).toHaveBeenCalledTimes(4);
 });
});
