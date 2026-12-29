import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { Command } from 'commander';
import { expect, it, vi } from 'vitest';
import { registerCodeCommands } from '../src/code/commands.js';
import { Composer } from '../src/code/composer.js';

const fake=vi.hoisted(()=>({
  enter:vi.fn(()=>({running:true})),ready:vi.fn(()=>true),leave:vi.fn(),
  start:vi.fn((provider:string,task:string)=>({id:'fixture',provider,state:'done',detail:task})),
  planner:vi.fn(async()=>({id:'fixture',verdict:'needs_person',summary:'Review required'})),
  turn:vi.fn(),read:vi.fn(async()=>({
    selected:{id:'build-tracker-canonical-master',current_gate:'P13',status:'IN_PROGRESS'},
    open:['Review tests'],remaining:1,
  })),
}));
vi.mock('../src/code/autopilot.js',()=>({Autopilot:class {
  enter=fake.enter; ready=fake.ready; leave=fake.leave;
}}));
vi.mock('../src/code/crew.js',()=>({Crew:class {
  list=()=>[]; probe=()=>[{provider:'claude',available:true}]; start=fake.start;
  status=()=>({id:'fixture',provider:'claude',state:'done',detail:'done'});
  output=()=>'fixture report'; close=vi.fn();
}}));
vi.mock('../src/code/echo-services.js',()=>({EchoServices:class {read=fake.read; close=vi.fn();}}));
vi.mock('../src/code/plan-finisher.js',()=>({
  planFinisher:async()=>({ok:true,active:[],asks:0,agents:4,busy:0}),
}));
vi.mock('../src/code/plan-objective.js',()=>({planObjective:fake.planner}));
vi.mock('../src/code/agent.js',async original=>({
  ...await original<typeof import('../src/code/agent.js')>(),runTurn:fake.turn,
}));

it('routes interactive /work consent through Autopilot and /claude through its own task prompt',async()=>{
  const root=mkdtempSync(join(tmpdir(),'echo-tty-'));
  const stdin=Object.assign(new PassThrough(),{isTTY:true,setRawMode:vi.fn()});
  const stdout=Object.assign(new PassThrough(),{isTTY:true,columns:140,rows:30});
  let screen='';
  stdout.on('data',chunk=>{screen+=chunk.toString();});
  const saved=Object.getOwnPropertyDescriptors(process);
  const lines=['/certforge verify \x1b[200~run-123\x1b[201~','/work','/work','/claude','Inspect the fixture','/claude','','/exit'];
  const answers=['n','y'];
  const atConfirmation:number[][]=[];
  const read=Composer.prototype.read,secondary=Composer.prototype.secondaryInput;
  try {
    vi.stubEnv('TERM','xterm');
    Object.defineProperty(process,'stdin',{configurable:true,value:stdin});
    Object.defineProperty(process,'stdout',{configurable:true,value:stdout});
    const output=vi.spyOn(console,'log').mockImplementation(()=>{});
    // Feed actual keypresses only once the real composer or approval reader owns input.
    vi.spyOn(Composer.prototype,'read').mockImplementation(function(this:Composer,details){
      const result=read.call(this,details);
      queueMicrotask(()=>stdin.write((lines.shift()??'/exit')+'\r'));
      return result;
    });
    vi.spyOn(Composer.prototype,'secondaryInput').mockImplementation(function<T>(this:Composer,kind:'tasks'|'approve',ask:()=>Promise<T>){
      atConfirmation.push([fake.enter.mock.calls.length,fake.planner.mock.calls.length,fake.start.mock.calls.length]);
      const result=secondary.call(this,kind,ask) as Promise<T>;
      queueMicrotask(()=>stdin.write((answers.shift()??'n')+'\r'));
      return result;
    });
    const cli=new Command();
    registerCodeCommands(cli);
    await cli.parseAsync(['chat','--workspace',root,'--state-dir',join(root,'state')],{from:'user'});
    expect(screen.match(/Enable Echo Autopilot for this session/g)).toHaveLength(2);
    expect(atConfirmation).toEqual([[0,0,0],[0,0,0]]);
    expect(fake.enter).toHaveBeenCalledOnce();
    expect(fake.ready).toHaveBeenCalled();
    expect(fake.planner).toHaveBeenCalledOnce();
    expect(fake.planner).toHaveBeenCalledWith('build-tracker-canonical-master','P13','Review tests',expect.any(AbortSignal));
    expect(fake.start).toHaveBeenCalledTimes(2);
    expect(fake.start).toHaveBeenNthCalledWith(1,'claude',expect.stringContaining('Review tests'));
    expect(fake.start).toHaveBeenNthCalledWith(2,'claude','Inspect the fixture');
    expect(screen.match(/claude task \(Enter submits, empty cancels\)/g)).toHaveLength(2);
    expect(output).toHaveBeenCalledWith(expect.stringContaining('Pasted command withheld'));
    expect(fake.turn).not.toHaveBeenCalled();
    expect(fake.leave).toHaveBeenCalledOnce();
    expect(stdin.setRawMode).toHaveBeenLastCalledWith(false);
  } finally {
    Object.defineProperty(process,'stdin',saved.stdin);
    Object.defineProperty(process,'stdout',saved.stdout);
    vi.restoreAllMocks();vi.unstubAllEnvs();
    stdin.destroy();stdout.destroy();rmSync(root,{recursive:true,force:true});
  }
},10000);
