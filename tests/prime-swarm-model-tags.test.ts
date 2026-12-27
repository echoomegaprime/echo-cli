import {expect,it,vi} from 'vitest';
import {inventory,askFleet} from '../src/prime/swarm-models.js';
const now=Date.now();
const lane=(provider:string,model:string)=>({ref:provider+'::'+model,provider,model});
const local=lane('ollama','qwen3:8b');
const hosted=lane('openrouter','meta-llama/llama-3.3-70b-instruct:free');
const roster=(...lanes:unknown[])=>({schema:'echo.maximalist.fleet-roster.v1',
 generated_at_iso:new Date(now).toISOString(),lanes});
const health=(ready=true,codex:string[]=[])=>({ready,session_seats:{models:{codex}}});
const list=(...lanes:unknown[])=>inventory(roster(...lanes),health(),now,true).models;

it('lists a tagged model with its exact provider and model',()=>{
 expect(list(local,hosted)).toMatchObject([local,hosted].map(({ref,provider,model})=>
  ({id:ref,provider,model,available:true})));
});
it('makes a tagged lane available only under the same conditions as any other lane',()=>{
 const r=roster(local);
 expect(inventory(r,health(),now,false).models.map(m=>m.available)).toEqual([false]);
 expect(inventory(r,health(false),now,true).models.map(m=>m.available)).toEqual([false]);
 for(const flag of [{trinity_only:true},{enabled:false},{available:false},{disabled:true}])
  expect(list({...local,...flag}).map(m=>m.available)).toEqual([false]);
 expect(list({...local,quarantined:true})).toEqual([]);
 expect(inventory(r,health(),now+37*3600000,true).models).toEqual([]);
});
it('asks a tagged lane once with its exact provider and model',async()=>{
 for(const {ref,provider,model} of [local,hosted]){
  const invoke=vi.fn().mockResolvedValue({ok:true,provider,model,text:'answer'});
  const sdk={invoke,read:vi.fn(),search:vi.fn()};
  expect(await askFleet({id:ref,prompt:'hello'},list(local,hosted),sdk))
   .toEqual({id:ref,text:'answer'});
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls[0][0]).toMatchObject({capability:'echo.llm.call',params:{provider,model}});
 }
});
it('lists a tagged session model but never opens it for direct messages',async()=>{
 const rows=inventory(roster(),health(true,['session-model:high']),now,true).models;
 const id='codex_session::session-model:high';
 expect(rows).toMatchObject([{id,provider:'codex_session',model:'session-model:high',available:false}]);
 const invoke=vi.fn(),sdk={invoke,read:vi.fn(),search:vi.fn()};
 await expect(askFleet({id,prompt:'hello'},rows,sdk)).rejects.toThrow('not admitted');
 expect(invoke).not.toHaveBeenCalled();
});
it('still drops malformed ids and lanes whose reference does not match',()=>{
 for(const model of ['',':','::',':8b','qwen3:','qwen3::8b','qwen3:8b:free','qwen3: 8b','qwen 3:8b',
  'qwen3:<8b>','<b>:8b','qwen3:8..b','qwen..3:8b','qwen3:8b\n','a'.repeat(158)+':8b'])
  expect(list(lane('ollama',model)),JSON.stringify(model)).toEqual([]);
 expect(list({...local,ref:'ollama::qwen3'})).toEqual([]);
 expect(list({...local,ref:'ollama:qwen3:8b'})).toEqual([]);
});
it('keeps the 160 character limit with and without a tag',()=>{
 for(const model of ['a'.repeat(160),'a'.repeat(157)+':8b'])
  expect(list(lane('ollama',model)).map(m=>m.model)).toEqual([model]);
 expect(list(lane('ollama','a'.repeat(161)))).toEqual([]);
});
