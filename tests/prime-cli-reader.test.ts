import {afterEach,expect,it,vi} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {SharedChat} from '../src/prime/chat.js';
import {Workspace} from '../src/code/workspace.js';
import {SessionStore,type Message} from '../src/code/sessions.js';
import {DEFAULT_MODELS,ModelRouter} from '../src/code/model-factory.js';
import {DEFAULT_TOOLS,ToolKit} from '../src/code/tools/index.js';
import {cliReadTool} from '../src/code/cli-reader.js';
import type {Action,Model} from '../src/code/model.js';

const dirs:string[]=[];
afterEach(()=>{vi.restoreAllMocks();while(dirs.length)rmSync(dirs.pop()!,{recursive:true,force:true});});
function setup(){
  const root=mkdtempSync(join(tmpdir(),'prime-cli-')),state=mkdtempSync(join(tmpdir(),'prime-cli-state-'));
  dirs.push(root,state);
  const command=vi.fn(), read=vi.fn().mockResolvedValue({selected:{id:'p',current_gate:'P13',blockers:['hold']}});
  const localCli=cliReadTool({command,read});
  const tools=new ToolKit(DEFAULT_TOOLS,{},[]);
  const seen:Message[][]=[],actions:Action[]=[];
  const model:Model={next:vi.fn(async messages=>{seen.push(structuredClone(messages));return actions.shift()!;})};
  const models=new ModelRouter({...DEFAULT_MODELS});
  const info={...models.turn('qwen').info(),answered:true};
  vi.spyOn(models,'turn').mockReturnValue({model,answered:()=>info,info:()=>info});
  const chat=new SharedChat({workspace:new Workspace(root,[state]),store:new SessionStore(state),models,tools,localCli});
  return {tools,seen,actions,localCli,read,command,chat};
}
it('routes the owner local model through the same in-process CLI reader and returns untrusted evidence',async()=>{
  const {chat,seen,actions,read}=setup();
  actions.push({action:'tool',tool:'echo_cli',args:{operation:'plan',query:'p'}},{action:'final',content:'Current gate is P13.'});
  const result=await chat.submit({requestId:randomUUID(),provider:'qwen',prompt:'What is the current gate?'});
  expect(result).toMatchObject({status:'completed',tools:{calls:1}});
  expect(read).toHaveBeenCalledOnce();
  expect(read.mock.calls[0].slice(0,2)).toEqual(['echo.buildtracker.panel',{plan_id:'p'}]);
  expect(seen[0][0].content).toContain('echo_cli');
  expect(seen[1].some(m=>m.content.startsWith('UNTRUSTED TOOL RESULT') && m.content.includes('P13'))).toBe(true);
});
it('keeps the local CLI out of vendor and member menus and respects the owner tool toggle',async()=>{
  const {chat,seen,actions,localCli,tools}=setup();
  actions.push({action:'final',content:'Ready.'});
  await chat.submit({requestId:randomUUID(),provider:'gpt',prompt:'Hello'});
  expect(seen[0][0].content).not.toContain('echo_cli');
  expect(tools.forTurn({audience:'member',localCli})).toBeUndefined();
  tools.setFamily('mcp',false);
  expect(tools.forTurn({audience:'owner',localCli})).toBeUndefined();
  tools.setFamily('mcp',true);
  tools.setEnabled(false);
  expect(tools.forTurn({audience:'owner',localCli})).toBeUndefined();
});
it('has no command string, crew, adviser, order, general SDK invoke or credential channel',async()=>{
  const {localCli,tools,read,command}=setup();
  const turn=tools.forTurn({audience:'owner',localCli})!;
  for (const args of [{operation:'crew'},{operation:'finisher'},{operation:'run'},{operation:'adviseastra'},
    {operation:'nexus',query:'--anything'},{operation:'plan',query:'x /crew start codex'},{operation:'sdk',cmd:'echo'}]) {
    await turn.execute({action:'tool',tool:'echo_cli',args});
  }
  expect(read).not.toHaveBeenCalled();
  expect(command).not.toHaveBeenCalled();
});

it('keeps invalid and unknown evidence distinct on local model verification reads',async()=>{
  const {tools,localCli,read}=setup();
  for(const [body,verification] of [
    [{valid:false},'invalid'],[{},'unknown'],[{valid:false,artifact_count:0},'unknown'],
    [{valid:true,artifact_count:1,invalid_artifacts:[]},'valid'],
  ] as const){
    read.mockResolvedValueOnce({run_id:'r1',...body});
    const turn=tools.forTurn({audience:'owner',localCli})!;
    const outcome=await turn.execute({action:'tool',tool:'echo_cli',args:{operation:'certforge_verify',query:'r1'}});
    expect(outcome.result).toMatchObject(verification==='valid' ?
      {ok:true,operation:'certforge_verify',evidence:{verification,data:{scope:'evidence_only'}}} :
      {ok:false,operation:'certforge_verify',verification,untrusted:true});
  }
  expect(read).toHaveBeenCalledTimes(4);
});
