import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planFinisher } from '../src/code/plan-finisher.js';

const spawn=vi.hoisted(()=>vi.fn());
vi.mock('node:child_process',()=>({spawn}));
const id='1229-063822-fbcf', second='1229-063822-fbc0';
const active={id,kind:'order',state:'open',project:'build-tracker',title:'private title',text:'private order'};
let replies: Record<string,unknown>, fail=false, hang=false;
const calls: Array<{stdout:PassThrough;unref:ReturnType<typeof vi.fn>}>=[];
beforeEach(()=>{
  fail=hang=false;
  replies={
    status:{finisher:'private goal',agents:4,builders:[{lane:1,state:'review'},{lane:5,state:'building'}],
      orders:[{id,state:'open',title:'private title'}]},
    orders:[active,{...active,id:second,state:'done'}],
    asks:[['product-step-P13','private answer']],
  };
  spawn.mockImplementation((_command:string,args:string[])=>{
    const verb=args.at(-2)!;
    const process=Object.assign(new EventEmitter(),{stdout:new PassThrough(),unref:vi.fn()});
    calls.push(process);
    if (!hang) queueMicrotask(()=>{
      const value=replies[verb];
      process.stdout.end(typeof value==='string' ? value : JSON.stringify(value));
      process.emit('close',fail?1:0);
    });
    return process;
  });
});
afterEach(()=>{
  calls.length=0;
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Finisher build-plan snapshot',()=>{
  it('reads exactly three fixed verbs and omits titles, order text, questions and closed entries',async()=>{
    const result=await planFinisher();
    expect(result).toEqual({ok:true,total:2,agents:4,busy:2,available:2,asks:1,
      active:[{id,state:'open',project:'build-tracker'}]});
    expect(spawn.mock.calls.map(([,args])=>args.slice(-2))).toEqual([
      ['status','--json'],['orders','--json'],['asks','--json'],
    ]);
    for (const [command,args,options] of spawn.mock.calls) {
      expect(options).toMatchObject({shell:false,stdio:['ignore','pipe','ignore']});
      expect([command,...args]).toContain('/home/forge/.local/bin/finisher');
      expect(options.env).not.toHaveProperty('FINISHER_BY');
    }
  });

  it.each(['asks','needs a look'])('preserves occupied order state %s even if it is paused',async state=>{
    replies.orders=[{...active,state}];
    replies.status={agents:1,builders:[],finisher:null,orders:[{id,state}]};
    if (state==='asks') replies.asks=[[id,'private question']];
    expect(await planFinisher()).toEqual({ok:true,agents:1,available:1,busy:0,total:1,asks:1,
      active:[{id,state,project:'build-tracker'}]});
  });

  it('accepts a new Finisher project without admitting paths or unbounded labels',async()=>{
    replies.orders=[{...active,project:'echo-new-product'},{...active,id:second,state:'done',project:'other-repo'}];
    expect(await planFinisher()).toMatchObject({ok:true,active:[{id,project:'echo-new-product'}]});
    if(process.platform==='win32') expect(spawn.mock.calls[0][2].env.ProgramData).toBe(process.env.ProgramData);
  });

  it('rejects stale, duplicate, malformed or unrecognized order summaries',async()=>{
    for (const bad of [
      [],[active,active],[{...active,id:id.slice(0,-1)}],[{...active,id:id+'-more'}],
      [{...active,state:'open pending'}],[{...active,state:'done'}],[{...active,state:'asks'}],
      [{...active,project:'private\nname'}],[{...active,project:'echo-cli/../../other'}],
      [{...active,kind:'unknown'}],[{...active,id:second}],
    ]) {
      replies.orders=bad;
      expect(await planFinisher()).toMatchObject({ok:false});
    }
  });

  it('refuses an unverified question, overlarge input, invalid JSON and process errors without echoing diagnostics',async()=>{
    for (const bad of [null,[[id,'private']],[[second,'private']],[[id]],[[id,'']],['private'],
      'private malformed input','private'.repeat(80000)]) {
      replies.asks=bad;
      const result=await planFinisher();
      expect(result).toMatchObject({ok:false});
      expect(JSON.stringify(result)).not.toContain('private');
    }
    replies.asks=[];
    fail=true;
    expect(await planFinisher()).toMatchObject({ok:false});
  });

  it('does not mistake a failed status probe for zero active work',async()=>{
    const original=replies.status as object;
    for (const bad of [
      {agents:0},{agents:5},{agents:'4'},{builders:[{lane:1,state:'unknown'}]},
      {orders:[]},{orders:[{id,state:'open'},{id,state:'open'}]},
    ]) {
      replies.status={...original,...bad};
      expect(await planFinisher()).toMatchObject({ok:false});
    }
  });

  it('respects cancellation before and during a read and applies one deadline across all three verbs',async()=>{
    expect(await planFinisher(AbortSignal.abort())).toMatchObject({ok:false});
    expect(spawn).not.toHaveBeenCalled();
    hang=true;
    const controller=new AbortController();
    const pending=planFinisher(controller.signal);
    controller.abort();
    expect(await pending).toMatchObject({ok:false,reason:expect.stringMatching(/cancelled/)});
    vi.useFakeTimers();
    const timed=planFinisher();
    await vi.advanceTimersByTimeAsync(15000);
    expect(await timed).toMatchObject({ok:false});
    expect(calls).toHaveLength(6);
    for(const child of calls) {
      expect(child.unref).toHaveBeenCalledOnce();
      expect(child.stdout.destroyed).toBe(true);
    }
  });
});
