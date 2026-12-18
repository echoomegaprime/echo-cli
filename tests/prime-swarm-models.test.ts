import {expect,it,vi} from 'vitest';
import {inventory,askFleet} from '../src/prime/swarm-models.js';
const now=Date.now();
const lane={ref:'google::gemini-2.5-flash',provider:'google',model:'gemini-2.5-flash'};
const r={schema:'echo.maximalist.fleet-roster.v1',generated_at_iso:new Date(now).toISOString(),lanes:[lane]};
const h={ready:true,session_seats:{models:{codex:['session-default']}}};
it('makes only eligible, fresh gate lanes selectable, never session or judge-only entries',()=>{
 expect(inventory(r,h,now,true).models.map(m=>m.available)).toEqual([true,false]);
 expect(inventory(r,h,now,false).models.every(m=>!m.available)).toBe(true);
 expect(inventory(r,h,now+37*3600000,true).models.some(m=>m.available)).toBe(false);
 for(const flag of [{quarantined:true},{trinity_only:true},{enabled:false},{available:false},{disabled:true}])
  expect(inventory({...r,lanes:[{...lane,...flag}]},h,now,true).models.some(m=>m.available)).toBe(false);
});
it('accepts exactly one selected provider and rejects missing or substituted answers without retry',async()=>{
 const invoke=vi.fn().mockResolvedValueOnce({ok:true,provider:'other',model:lane.model,text:'wrong'}).mockResolvedValueOnce({ok:true,provider:lane.provider,model:lane.model,text:'answer'});
 const sdk={invoke,read:vi.fn(),search:vi.fn()},rows=inventory(r,h,now,true).models;
 await expect(askFleet({id:'codex_session::session-default',prompt:'hello'},rows,sdk)).rejects.toThrow();
 expect(invoke).not.toHaveBeenCalled();
 await expect(askFleet({id:lane.ref,prompt:'hello'},rows,sdk)).rejects.toThrow();
 expect(invoke).toHaveBeenCalledTimes(1);
 expect(await askFleet({id:lane.ref,prompt:'hello'},rows,sdk)).toEqual({id:lane.ref,text:'answer'});
 expect(invoke.mock.calls[0][0]).toMatchObject({capability:'echo.llm.call',params:{allow_reroute:false,model:lane.model,provider:lane.provider}});
});
