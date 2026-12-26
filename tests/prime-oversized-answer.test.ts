import {describe,expect,it,vi} from 'vitest';
import {PrimeHub,unwrap,type SdkBroker} from '../src/prime/hub.js';

const capability={id:'echo.test.answer'};
const capabilityRecord={capability,registration_state:'registered',health_status:'green'};

describe('oversized SDK answers',()=>{
 it('reports an oversized HTTP-style successful answer as uncertain',async()=>{
  const invoke=vi.fn(async()=>({status_code:200,body:'x'.repeat(1048577)}));
  const prime=new PrimeHub({capabilities:[],sdk:{search:async()=>[],read:async()=>capabilityRecord,invoke}});
  const ticket=await prime.prepare({target:'sdk',name:capability.id,arguments:{}});
  const result=await prime.execute(ticket.id,ticket.digest);
  expect(result.state).toBe('uncertain');expect(result.detail).toContain(ticket.requestId);expect(invoke).toHaveBeenCalledTimes(1);
 });

 it('reports an oversized plain successful answer as uncertain',async()=>{
  const invoke=vi.fn(async()=>({ok:true,data:'x'.repeat(1048577)}));
  const prime=new PrimeHub({capabilities:[],sdk:{search:async()=>[],read:async()=>capabilityRecord,invoke}});
  const ticket=await prime.prepare({target:'sdk',name:capability.id,arguments:{}});
  const result=await prime.execute(ticket.id,ticket.digest);
  expect(result.state).toBe('uncertain');expect(result.detail).toContain(ticket.requestId);expect(invoke).toHaveBeenCalledTimes(1);
 });

 it.each(['SDK gate response exceeds bounded limit','SDK gate body exceeds bounded limit','SDK result exceeds bounded limit'])('treats %s as uncertain after the gate answered',async error=>{
  const invoke=vi.fn(async()=>({isError:true,error}));
  const prime=new PrimeHub({capabilities:[],sdk:{search:async()=>[],read:async()=>capabilityRecord,invoke}});
  const ticket=await prime.prepare({target:'sdk',name:capability.id,arguments:{}});
  const result=await prime.execute(ticket.id,ticket.digest);
  expect(result.state).toBe('uncertain');expect(result.detail).toContain(ticket.requestId);expect(invoke).toHaveBeenCalledTimes(1);
 });

 it('keeps the pre-send request bound and scope refusals blocked, while small answers return',async()=>{
  const cases=[
   ['SDK request exceeds bounded limit','blocked'],
   ['Scope required: llm.invoke','blocked'],
   [{status_code:200,body:{answer:'small'}},'returned'],
  ] as const;
  for(const [answer,state] of cases){
   const invoke=vi.fn(async()=>typeof answer==='string'?{isError:true,error:answer}:answer);
   const prime=new PrimeHub({capabilities:[],sdk:{search:async()=>[],read:async()=>capabilityRecord,invoke}});
   const ticket=await prime.prepare({target:'sdk',name:capability.id,arguments:{}});
   const result=await prime.execute(ticket.id,ticket.digest);
   expect(result.state).toBe(state);expect(invoke).toHaveBeenCalledTimes(1);
  }
 });

 it('keeps exported unwrap size behavior unchanged',()=>{
  expect(()=>unwrap({status_code:200,body:'x'.repeat(1048577)})).toThrow('Payload exceeds bounded limit');
 });
});
