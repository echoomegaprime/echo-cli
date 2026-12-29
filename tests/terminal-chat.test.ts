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
  createInterface:()=> Object.assign(new EventEmitter(),{close:vi.fn(),question:async()=>state.lines.shift()||'/exit'}),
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
