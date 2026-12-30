import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspace } from '../src/code/workspace.js';
import { runTurn } from '../src/code/agent.js';
import { SessionStore } from '../src/code/sessions.js';

let root:string, workspace:Workspace, store:SessionStore;
beforeEach(()=>{
  root=mkdtempSync(join(tmpdir(),'echo-search-'));
  const state=join(root,'sessions');
  store=new SessionStore(state);
  workspace=new Workspace(root,[state]);
  mkdirSync(state,{recursive:true});
  writeFileSync(join(state,'hidden.txt'),'build tracker');
  writeFileSync(join(root,'.env'),'build tracker');
  writeFileSync(join(root,'visible.txt'),'password=hidden\nbuild tracker password=hidden\n');
});
afterEach(()=>{
  vi.useRealTimers();
  vi.restoreAllMocks();
  rmSync(root,{recursive:true,force:true});
});

it('keeps the same secret filtering and host exclusions while the event loop stays live',async()=>{
  let beat=false;
  const timer=setTimeout(()=>{beat=true;},0);
  try {
    const hits=await workspace.searchAsync('build tracker');
    expect(beat).toBe(true);
    expect(hits).toEqual(workspace.search('build tracker'));
    expect(hits).toEqual([{path:'visible.txt',line:2,text:'build tracker password=[REDACTED]'}]);
    expect(await workspace.searchAsync('hidden')).toEqual([]);
  } finally { clearTimeout(timer); }
});

it('bounds startup and scan time without returning an empty match list on timeout',async()=>{
  await expect(workspace.searchAsync('x'.repeat(201))).rejects.toThrow(/1-200/);
  await expect(workspace.searchAsync('x',AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'});
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
  const check=expect(workspace.searchAsync('build tracker')).rejects.toMatchObject({name:'TimeoutError'});
  vi.advanceTimersByTime(8000);
  await check;
});

it('can interrupt the model search, releases the lease and makes no second model call',async()=>{
  const controller=new AbortController(), session=store.create(workspace.root,'test');
  const next=vi.fn().mockResolvedValue({action:'search',query:'build tracker'});
  const action=runTurn({workspace,store,sessionId:session.id,model:{next},prompt:'inspect',signal:controller.signal});
  setTimeout(()=>controller.abort(),1);
  expect(await action).toMatchObject({status:'interrupted'});
  expect(next).toHaveBeenCalledOnce();
  expect(store.get(session.id).status).toBe('interrupted');
  store.lease(session.id)();
});

it('allows a final answer but refuses repeated scans after a timeout',async()=>{
  const session=store.create(workspace.root,'test');
  const search=vi.spyOn(workspace,'searchAsync').mockRejectedValue(new DOMException('timed out','TimeoutError'));
  const next=vi.fn().mockResolvedValueOnce({action:'search',query:'build tracker'})
    .mockResolvedValueOnce({action:'search',query:'build'})
    .mockResolvedValueOnce({action:'final',content:'Unverified'});
  const result=await runTurn({workspace,store,sessionId:session.id,model:{next},prompt:'inspect'});
  expect(result.status).toBe('completed');
  expect(search).toHaveBeenCalledOnce();
  expect(JSON.stringify(store.get(session.id).messages)).toContain('Search already failed');
});
