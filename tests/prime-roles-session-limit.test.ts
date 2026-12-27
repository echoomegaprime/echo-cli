import {describe,it,expect,vi} from 'vitest';
import {resolve} from 'node:path';
import {FleetRoles,type PrimeRole} from '../src/prime/roles.js';

const create=()=>new FleetRoles({runtimeDir:resolve('missing-prime-runtime')});
const fill=(roles:FleetRoles,count:number,prefix='c')=>{
 for(let i=0;i<count;i++)roles.pin(prefix+i,'architect');
};
const stateOf=async(roles:FleetRoles,id:string)=>(await roles.select('Build',id)).state;
const pinned={role:'architect',pinned:true,source:'pin'};
const released={role:'builder',pinned:false,source:'rules'};

describe('fleet role conversation limit',()=>{
 it('selects a role for each new conversation beyond the limit',async()=>{
  const roles=create();
  for(let i=0;i<1001;i++)expect(await stateOf(roles,'c'+i)).toMatchObject(released);
  expect(()=>roles.pin('new','architect')).not.toThrow();
  expect(await stateOf(roles,'new')).toMatchObject({...pinned,available:false});
 });
 it('accepts new conversations after thousands of pinned ones and forgets the oldest',async()=>{
  const roles=create();fill(roles,5000);
  expect(await stateOf(roles,'new')).toMatchObject(released);
  expect(await stateOf(roles,'c4999')).toMatchObject(pinned);
  expect(await stateOf(roles,'c0')).toMatchObject(released);
 });
 it('releases only the least recently used conversation when room is needed',async()=>{
  const roles=create();fill(roles,1000);
  expect(await stateOf(roles,'c0')).toMatchObject(pinned);
  roles.pin('new','architect');
  for(const id of ['c0','c2','c999','new'])expect(await stateOf(roles,id)).toMatchObject(pinned);
  expect(await stateOf(roles,'c1')).toMatchObject(released);
 });
 it('keeps the pin of a conversation that is used regularly',async()=>{
  const roles=create();roles.pin('regular','architect');
  for(let round=0;round<10;round++){
   fill(roles,400,'round'+round+'-');
   expect(await stateOf(roles,'regular')).toMatchObject(pinned);
  }
 });
 it('keeps unpinning and refuses invalid pins without releasing a conversation',async()=>{
  const roles=create();fill(roles,1000);
  expect(()=>roles.pin('new','root' as PrimeRole)).toThrow('Invalid role pin');
  expect(()=>roles.pin('','architect')).toThrow('Invalid role pin');
  expect(()=>roles.pin('x'.repeat(101),'architect')).toThrow('Invalid role pin');
  expect(await stateOf(roles,'c0')).toMatchObject(pinned);
  roles.pin('c0',null);expect(await stateOf(roles,'c0')).toMatchObject(released);
 });
 it('reports a change only on a real switch while other conversations are released',async()=>{
  const roles=create();
  vi.spyOn(roles,'load').mockImplementation(async name=>({
   name,role:'Role',boot:'Boot',sha256:'0'.repeat(64),
   skill:{name:'echo-'+name+'-power',description:'method',frontmatter:'L1',body:'L2'},
  }));
  expect((await roles.select('Build','regular')).changed).toBe(true);
  for(let round=0;round<3;round++){
   fill(roles,600,'round'+round+'-');
   expect((await roles.select('Build','regular')).changed).toBe(false);
  }
  expect((await roles.select('Inspect','regular')).changed).toBe(true);
 });
});
