import {describe,expect,it} from 'vitest';
import {AutoAgents,type ToolContext} from '../src/code/tools/autoagents.js';
import type {BotsClient} from '../src/prime/bots.js';

type Row=Record<string,unknown>;
const GROUP='a'.repeat(32),ctx:ToolContext={owner:true,prompt:'Inspect bot data'};
const rows=(count:number):Row[]=>Array.from({length:count},(_,i)=>({id:i,text:`item ${i}`}));

describe('bounded bot workspace and group results',()=>{
 it('marks only the object holding a shortened workspace list',async()=>{
  const data={controls:rows(45),sibling:{values:rows(2)}};
  const auto=new AutoAgents({bots:{workspace:async()=>data} as unknown as BotsClient});
  const result=await auto.workspace('browser.act',{},{...ctx}) as {data:Row};
  expect(result.data.controls).toEqual(rows(40));
  expect(result.data.truncated).toBe(true);
  expect((result.data.sibling as Row).truncated).toBeUndefined();
 });

 it('marks the group holding a shortened transcript and preserves redaction',async()=>{
  const messages=rows(45);messages[1].text='password=plain-sample';
  const group={group_id:GROUP,messages,other:{state:'ready'}};
  const auto=new AutoAgents({bots:{group:async()=>group} as unknown as BotsClient});
  const result=await auto.groupStatus({group_id:GROUP},ctx) as {group:Row};
  const kept=rows(40);kept[1].text='password=[REDACTED]';
  expect(result.group.messages).toEqual(kept);
  expect(result.group.truncated).toBe(true);
  expect((result.group.other as Row).truncated).toBeUndefined();
  expect((result.group.messages as Row[])[1].text).toBe('password=[REDACTED]');
  expect(JSON.stringify(result)).not.toContain('plain-sample');
 });

 it('marks an object whose fields are shortened, including an existing false mark',async()=>{
  const fields:Row={};for(let i=0;i<45;i++)fields[`field_${i}`]=i;
  const auto=new AutoAgents({bots:{workspace:async()=>({fields,service:{truncated:false,controls:rows(45)},kept:{value:1}})} as unknown as BotsClient});
  const result=await auto.workspace('read',{},ctx) as {data:Row};
  expect(Object.keys(result.data.fields as Row)).toHaveLength(41);
  expect((result.data.fields as Row).field_39).toBe(39);
  expect((result.data.fields as Row).truncated).toBe(true);
  expect((result.data.service as Row).truncated).toBe(true);
  expect((result.data.kept as Row).truncated).toBeUndefined();
 });

 it('keeps the truncation mark true when an existing false mark follows a shortened list',async()=>{
  const auto=new AutoAgents({bots:{workspace:async()=>({service:{controls:rows(45),truncated:false}})} as unknown as BotsClient});
  const result=await auto.workspace('read',{},ctx) as {data:Row};
  expect((result.data.service as Row).controls).toEqual(rows(40));
  expect((result.data.service as Row).truncated).toBe(true);
 });

 it('does not add a mark when values fit the limits',async()=>{
  const value={controls:rows(40),fields:Object.fromEntries(Array.from({length:40},(_,i)=>[`field_${i}`,i]))};
  const auto=new AutoAgents({bots:{workspace:async()=>value} as unknown as BotsClient});
  const result=await auto.workspace('read',{},ctx) as {data:Row};
  expect(result.data).toEqual(value);
 });
});
