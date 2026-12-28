import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {AutoAgents,autoagentTools,type ToolContext} from '../src/code/tools/autoagents.js';
import {BotsClient,DEFAULT_BOTS} from '../src/prime/bots.js';

interface Schema {
 type?:string;description?:string;required?:string[];
 properties?:Record<string,Schema>;anyOf?:Schema[];oneOf?:Schema[];
}
const context:ToolContext={owner:true,prompt:'Run the existing bot every 30 minutes'};
const bot_id='a'.repeat(32);
const objectForms=[
 ['every_s'],['at','tz','weekdays'],['once_at','tz'],['at','tz','monthdays'],['cron','tz'],
];

/** Every alternative of a schema, through any nesting of anyOf and oneOf. */
function alternatives(schema:Schema):Schema[]{
 const nested=[...(schema.anyOf??[]),...(schema.oneOf??[])];
 return nested.length?nested.flatMap(alternatives):[schema];
}
function tool(name:string){
 const tools=autoagentTools(new AutoAgents({bots:new BotsClient(DEFAULT_BOTS)}));
 const found=tools.find(t=>t.name===name);
 if(!found)throw new Error('Missing tool '+name);
 return found;
}
const inputOf=(name:string)=>tool(name).inputSchema as Schema;
const typesOf=(schema:Schema)=>alternatives(schema).map(s=>s.type);
const formsOf=(schema:Schema)=>alternatives(schema)
 .filter(s=>s.type==='object').map(s=>s.required);

let requests:{method:string;body?:unknown}[]=[];
const puts=()=>requests.filter(r=>r.method==='PUT');
beforeEach(()=>{
 requests=[];
 vi.stubGlobal('fetch',async(_url:unknown,init?:{method?:string;body?:string})=>{
  const body=init?.body===undefined?undefined:JSON.parse(init.body) as unknown;
  requests.push({method:init?.method??'GET',body});
  return new Response(JSON.stringify({bot_id,status:'paused'}),{status:200});
 });
});
afterEach(()=>{vi.unstubAllGlobals();});

describe('update_bot schedule schema',()=>{
 it('offers null and every object form, but no number',()=>{
  const schedule=inputOf('update_bot').properties!.patch.properties!.schedule;
  expect(typesOf(schedule)).not.toContain('integer');
  expect(typesOf(schedule)).not.toContain('number');
  expect(typesOf(schedule)).toContain('null');
  expect(formsOf(schedule)).toEqual(objectForms);
  expect(schedule.description).not.toMatch(/minute/i);
 });

 it.each(['make_agent','make_bot'])('keeps the whole-minute shorthand in %s',name=>{
  const schedule=inputOf(name).properties!.schedule;
  expect(typesOf(schedule)).toContain('integer');
  expect(typesOf(schedule)).toContain('null');
  expect(formsOf(schedule)).toEqual(objectForms);
 });

 it.each([1,30,10080])('still refuses the number %s without a PUT',async schedule=>{
  await expect(tool('update_bot').run({bot_id,patch:{schedule}},context))
   .rejects.toMatchObject({status:400});
  expect(puts()).toEqual([]);
 });

 it.each([{every_s:1800},null])('sends the schedule %j in one PUT',async schedule=>{
  await tool('update_bot').run({bot_id,patch:{schedule}},context);
  expect(puts()).toEqual([{method:'PUT',body:{schedule}}]);
 });
});
