import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { it, expect, vi } from 'vitest';
import { registerCodeCommands } from '../src/code/commands.js';
import { runTurn } from '../src/code/agent.js';
import { runFinisher } from '../src/code/finisher.js';

const state = vi.hoisted(()=>({lines:[] as string[]}));
vi.mock('node:readline/promises',()=>({
  createInterface:()=>{
    const prompt=Object.assign(new EventEmitter(),{close:vi.fn(),question:async()=>state.lines.shift()||'/exit',
      setPrompt:vi.fn(),prompt:()=>{queueMicrotask(()=>{
        if(prompt.listenerCount('line')) prompt.emit('line',state.lines.shift()||'/exit');
      });}});
    return prompt;
  },
}));
vi.mock('../src/code/agent.js',async original=>({
  ...await original<typeof import('../src/code/agent.js')>(),runTurn:vi.fn(async()=>({status:'completed'})),
}));
vi.mock('../src/code/finisher.js',async original=>({
  ...await original<typeof import('../src/code/finisher.js')>(),runFinisher:vi.fn(),
}));

async function invoke(lines:string[],args:string[]) {
  const tty=Object.getOwnPropertyDescriptor(process.stdin,'isTTY');
  Object.defineProperty(process.stdin,'isTTY',{configurable:true,value:true});
  const dir=mkdtempSync(join(tmpdir(),'echo-desk-'));
  const print=vi.spyOn(console,'log').mockImplementation(()=>{});
  const cli=new Command();
  const count=process.listenerCount('SIGTERM');
  state.lines=lines;
  try{
    registerCodeCommands(cli);
    await cli.parseAsync(['chat','--state-dir',join(dir,'state'),...args],{from:'user'});
    return print.mock.calls.map(([s])=>s).join('\n');
  }finally{
    if(tty) Object.defineProperty(process.stdin,'isTTY',tty);
    else Reflect.deleteProperty(process.stdin,'isTTY');
    print.mockRestore();
    rmSync(dir,{recursive:true,force:true});
    expect(process.listenerCount('SIGTERM')).toBe(count);
  }
}
it('keeps desk commands, bad arguments and Finisher operator requests out of model history',async()=>{
  const log=await invoke(['/desk','/crew','/github help','/builders 0','/builders 2','/crew start foo -- task','/details','review this'],[]);
  expect(log).toContain('Terminal');
  expect(runFinisher).toHaveBeenCalledWith(['agents','2'],expect.anything());
  expect(runTurn).toHaveBeenCalledOnce();
  expect(vi.mocked(runTurn).mock.calls[0][0].prompt).toBe('review this');
  expect(vi.mocked(runTurn).mock.calls[0][0].tools).toBeUndefined();
});
it('enables only explicit local model tools, never vendor CLIs',async()=>{
  vi.mocked(runTurn).mockClear();
  await expect(invoke([],['--echo-tools','--provider','claude'])).rejects.toThrow(/local qwen/);
  await invoke(['search'],['--echo-tools']);
  const tools=vi.mocked(runTurn).mock.calls[0][0].tools;
  expect(tools?.instructions()).toContain('echo_services');
  expect(tools?.instructions()).not.toContain('crew start');
});

it('does not dispatch a task block as a slash command and surfaces unsupported claims',async()=>{
  vi.mocked(runFinisher).mockClear();
  vi.mocked(runTurn).mockClear();
  vi.mocked(runTurn).mockResolvedValueOnce({
    status:'completed',pending:0,answer:'From a report',sessionId:'test',mode:'read-only',
    answerVerification:'unverified_model_text',evidence:[],
    claims:{total:1,verified:0,byKind:{},unverified:[{kind:'url',value:'https://example.org',start:0,end:19}]},
  });
  const log=await invoke(['/tasks','/builders 4','Check the plan','/end','/exit'],[]);
  expect(runFinisher).not.toHaveBeenCalled();
  expect(runTurn).toHaveBeenCalledOnce();
  expect(vi.mocked(runTurn).mock.calls[0][0].prompt).toBe('/builders 4\nCheck the plan');
  expect(log).toContain('1 unverified identifier');
  expect(log).not.toContain('example.org');
});

it('drains oversized task blocks, refuses long lines, and keeps the chat and commands alive',async()=>{
  vi.mocked(runFinisher).mockClear();
  vi.mocked(runTurn).mockClear();
  const large='x'.repeat(12000);
  const log=await invoke(['/TASKS',large,'overflow','/builders 3','/end',large+'!','/Unknown data','/Crew list','ok'],[]);
  expect(log).toContain('Task block too large');
  expect(log).toContain('Prompt exceeds');
  expect(log).toContain('Unknown terminal command');
  expect(runFinisher).not.toHaveBeenCalled();
  expect(runTurn).toHaveBeenCalledOnce();
  expect(vi.mocked(runTurn).mock.calls[0][0].prompt).toBe('ok');
});
it('keeps the session open when a turn rejects and preserves code tabs',async()=>{
  vi.mocked(runTurn).mockClear();
  vi.mocked(runTurn).mockRejectedValueOnce(new Error('Prompt or step budget invalid'))
    .mockResolvedValueOnce({status:'completed',pending:0,answer:'\tmake test\tend',sessionId:'test',mode:'read-only',
      answerVerification:'unverified_model_text',evidence:[]});
  const log=await invoke(['first','second'],[]);
  expect(runTurn).toHaveBeenCalledTimes(2);
  expect(log).toContain('Prompt or step budget invalid');
  expect(log).toContain('\tmake test\tend');
});

it('selects the pinned FORGE 27B for plain interactive chat and respects an explicit override',async()=>{
  const original=process.env.ECHO_CODE_MODEL;
  try{
    delete process.env.ECHO_CODE_MODEL;
    vi.mocked(runTurn).mockClear();
    await invoke(['inspect'],[]);
    expect(vi.mocked(runTurn).mock.calls[0][0].model).toMatchObject({model:'huihui_ai/Qwen3.8-abliterated:27b',endpoint:{port:'11501'}});
    await invoke(['inspect'],['--model','fixture']);
    expect(vi.mocked(runTurn).mock.calls[1][0].model).toMatchObject({model:'fixture',endpoint:{port:'11434'}});
  }finally{
    if(original!==undefined)process.env.ECHO_CODE_MODEL=original;
  }
});
