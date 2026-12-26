import {describe,expect,it,vi} from 'vitest';
import {PrimeHub,type Capability,type SdkBroker} from '../src/prime/hub.js';

const capability=(id:string,over:Partial<Capability>={}):Capability=>({
 id,registered:true,health:'green',category:'image',description:'fixture',...over,
});
const broker=(rows:Capability[]):SdkBroker=>({
 search:vi.fn(async()=>rows),read:vi.fn(async()=>({})),invoke:vi.fn(async()=>({})),
});

describe('PrimeHub.refresh',()=>{
 it('merges live rows without losing the stored Studio medium or health',async()=>{
  const sdk=broker([
   capability('echo.known',{registered:false,health:'unknown',category:'discovered',description:'live'}),
   capability('echo.new',{health:'yellow',category:'voice',description:'new live'}),
  ]);
  const hub=new PrimeHub({capabilities:[capability('echo.known',{health:'green',category:'image',scope:'studio'})],sdk});

  const rows=await hub.refresh('known');

  expect(rows).toEqual([
   capability('echo.known',{registered:false,health:'green',category:'image',description:'fixture',scope:'studio'}),
   capability('echo.new',{health:'yellow',category:'voice',description:'new live'}),
  ]);
  expect(hub.capabilities()).toEqual(rows);
  expect(hub.capabilities().filter(c=>c.id==='echo.known')).toHaveLength(1);
 });

 it('updates a known health when the live row reports one',async()=>{
  const sdk=broker([capability('echo.known',{health:'red',category:'discovered'})]);
  const hub=new PrimeHub({capabilities:[capability('echo.known',{health:'green',category:'video'})],sdk});

  await hub.refresh('known');

  expect(hub.capabilities()).toEqual([capability('echo.known',{health:'red',category:'video'})]);
 });

 it('leaves catalog entries absent from the search unchanged',async()=>{
  const untouched=capability('echo.untouched',{category:'music',health:'yellow'});
  const sdk=broker([capability('echo.found',{category:'voice'})]);
  const hub=new PrimeHub({capabilities:[untouched],sdk});

  await hub.refresh('found');

  expect(hub.capabilities()).toEqual([untouched,capability('echo.found',{category:'voice'})]);
 });

 it('rejects invalid queries before calling the broker',async()=>{
  const sdk=broker([]),hub=new PrimeHub({capabilities:[],sdk});

  await expect(hub.refresh('')).rejects.toThrow();
  await expect(hub.refresh('x'.repeat(151))).rejects.toThrow();
  expect(sdk.search).not.toHaveBeenCalled();
 });
});
