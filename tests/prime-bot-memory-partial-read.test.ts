import {describe,expect,it} from 'vitest';
import {OwnerBotTools} from '../src/prime/bot-tools.js';
import {AutoAgents,type ToolContext} from '../src/code/tools/autoagents.js';

const context:ToolContext={owner:true,prompt:'Update a bot memory note',sessionId:'memory-test',requestId:'memory-request'};
const read=(bot_id:string)=>({action:'tool' as const,tool:'bot_memory_read',args:{bot_id}});
const edit=(bot_id:string,text:string,expected_revision=7)=>({action:'tool' as const,tool:'bot_memory_edit',args:{bot_id,text,expected_revision}});
const batch=(calls:ReturnType<typeof read>[])=>({action:'tools' as const,calls});

function fixture(){
 const notes=new Map<string,{revision:number;text:string}>(),edits:unknown[]=[];
 const bots={workspace:async(operation:string,input:unknown)=>{
  const args=input as {bot_id:string;text?:string;expected_revision?:number};
  const note=notes.get(args.bot_id)??{revision:7,text:''};
  if(operation==='memory.edit'){
   edits.push(input);notes.set(args.bot_id,{revision:note.revision+1,text:args.text??''});
  }
  return {bot_id:args.bot_id,scope:'bot:'+args.bot_id,revision:note.revision,text:note.text};
 }};
 const auto=new AutoAgents({bots});
 return {tools:new OwnerBotTools({tools:()=>auto.tools()},context),notes,edits};
}

describe('bot memory read/edit safety',()=>{
 it('refuses a single edit after the owner reply clips the note and keeps the reply bounded',async()=>{
  const bot_id='a'.repeat(32),text='long note '.repeat(700),edits:unknown[]=[];
  const isolated=new AutoAgents({bots:{workspace:async(operation:string,input:unknown)=>{if(operation==='memory.edit')edits.push(input);return {bot_id,scope:'bot:'+bot_id,revision:7,text};}}});
  const owner=new OwnerBotTools({tools:()=>isolated.tools()},context);
  const readResult=await owner.execute(read(bot_id));
  expect(JSON.stringify(readResult.result).length).toBeLessThanOrEqual(6000);
  const result=(await owner.execute(edit(bot_id,text+'added'))).result as {ok?:boolean;error?:string};
  expect(result.ok).toBe(false);expect(result.error).toEqual(expect.any(String));expect(result.error).not.toBe('');expect(edits).toEqual([]);
 });

 it('tracks clipped notes per bot in a batch while allowing a whole short note',async()=>{
  const first='b'.repeat(32),second='c'.repeat(32),short='d'.repeat(32),{tools,edits}=fixture();
  const notes=new Map([[first,'first '.repeat(500)],[second,'second '.repeat(500)],[short,'small note']]);
  const auto=new AutoAgents({bots:{workspace:async(operation:string,input:unknown)=>{const args=input as {bot_id:string;text?:string};const text=notes.get(args.bot_id)??'';if(operation==='memory.edit')edits.push(input);return {bot_id:args.bot_id,scope:'bot:'+args.bot_id,revision:7,text};}}});
  const owner=new OwnerBotTools({tools:()=>auto.tools()},context);
  await owner.execute(batch([read(first),read(second),read(short)]));
  expect((await owner.execute(edit(first,'replacement'))).result).toMatchObject({ok:false});
  expect((await owner.execute(edit(second,'replacement'))).result).toMatchObject({ok:false});
  expect((await owner.execute(edit(short,'new short'))).result).toMatchObject({kind:'bot_workspace'});
  expect(edits).toHaveLength(1);expect(edits[0]).toMatchObject({bot_id:short,text:'new short',expected_revision:7});
 });

 it('clears the refusal after a complete reread, and permits edits without a reread',async()=>{
  const bot_id='e'.repeat(32),{edits}=fixture();let text='large '.repeat(700);
  const auto=new AutoAgents({bots:{workspace:async(operation:string,input:unknown)=>{const args=input as {bot_id:string;text?:string};if(operation==='memory.edit'){edits.push(input);text=args.text??'';}return {bot_id,scope:'bot:'+bot_id,revision:7,text};}}});
  const owner=new OwnerBotTools({tools:()=>auto.tools()},context);
  await owner.execute(read(bot_id));expect((await owner.execute(edit(bot_id,'blocked'))).result).toMatchObject({ok:false});
  text='short again';await owner.execute(read(bot_id));
  expect((await owner.execute(edit(bot_id,'accepted'))).result).toMatchObject({kind:'bot_workspace'});
  const other='f'.repeat(32);expect((await owner.execute(edit(other,'no read needed'))).result).toMatchObject({kind:'bot_workspace'});
  expect(edits).toHaveLength(2);expect(edits[0]).toMatchObject({text:'accepted',expected_revision:7});
 });

 it('keeps redaction and non-owner refusals before the bots client',async()=>{
  const bot_id='1'.repeat(32),{tools,edits}=fixture();
  const redacted=(await tools.execute(edit(bot_id,'contains [REDACTED]'))).result as {ok?:boolean};
  expect(redacted.ok).toBe(false);expect(edits).toEqual([]);
  const deniedAuto=new AutoAgents({bots:{workspace:async()=>({})}});
  const denied=new OwnerBotTools({tools:()=>deniedAuto.tools()},{...context,owner:false});
  expect(((await denied.execute(edit(bot_id,'text'))).result as {ok?:boolean}).ok).toBe(false);
 });
});
