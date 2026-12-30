import { EventEmitter } from 'node:events';
import { it, expect, vi } from 'vitest';
import { Modes, MODES, allowedAction, nextPrompt } from '../src/code/modes.js';

function fixture(){
  const plugin={enter:vi.fn(()=>({running:true})),leave:vi.fn(),next:vi.fn()};
  const mode=new Modes('read-only',plugin);
  return {plugin,mode};
}
it('starts in read-only Plan, switches all five ways, and disarms on exit',()=>{
  const {plugin,mode}=fixture();
  expect(mode.current).toBe('plan');
  expect(mode.task).toBe('read-only');
  expect(new Set(Array.from({length:5},()=>{mode.cycle();return mode.current}))).toEqual(new Set(MODES));
  expect(plugin.enter).toHaveBeenCalledOnce();
  expect(plugin.leave).toHaveBeenCalledOnce();
  mode.select('echo-autopilot');
  mode.close();
  expect(plugin.leave).toHaveBeenCalledTimes(2);
});
it('leaves a held autopilot visibly stopped, never auto-selects bypass, and cannot change modes on unconfirmed disarm',()=>{
  const {plugin,mode}=fixture();
  plugin.enter.mockReturnValueOnce({running:false,reason:'Paused'});
  mode.select('echo-autopilot');
  expect(mode.label()).toContain('Paused');
  expect(mode.task).toBe('read-only');
  plugin.leave.mockImplementationOnce(()=>{throw new Error('disarm failed')});
  expect(()=>mode.select('bypass-permissions')).toThrow();
  expect(mode.current).toBe('echo-autopilot');
  expect(mode.armed).toBe(false);
  mode.select('manual');
  expect(mode.current).toBe('manual');
});
it('preserves the draft and removes listeners before an action approval',async()=>{
  const {mode}=fixture(), input=new EventEmitter();
  const prompt={line:'still typing',setPrompt:vi.fn(),prompt:vi.fn(),question:vi.fn(async()=>{
    input.emit('keypress','',{name:'tab',shift:false});
    expect(mode.current).toBe('plan');
    input.emit('keypress','',{name:'tab',shift:true});
    return 'still typing';
  })};
  expect(await nextPrompt(mode,prompt,input,new AbortController().signal)).toBe('still typing');
  expect(prompt.line).toBe('still typing');
  expect(prompt.prompt).toHaveBeenCalledWith(true);
  expect(input.listenerCount('keypress')).toBe(0);
  expect(mode.current).toBe('bypass-permissions');
});
it('distinguishes local confirmation policies and never grants apply rights',async()=>{
  const {mode}=fixture();
  const ask=vi.fn(async()=>false);
  const read={action:'read' as const,path:'src/a.ts'}, edit={action:'propose' as const,path:'a',content:'private'};
  for (const [name,r,e] of [['manual',false,false],['auto',true,false],['plan',true,false],
    ['bypass-permissions',true,true],['echo-autopilot',true,true]] as const) {
    mode.select(name);
    expect(await allowedAction(name,read,ask)).toBe(r);
    expect(await allowedAction(name,edit,ask)).toBe(e);
  }
  expect(ask).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(ask.mock.calls)).not.toContain('private');
});
it('only continues completed local answers and stops on questions, approval, duplicate or budget',()=>{
  const {mode,plugin}=fixture();
  mode.select('echo-autopilot');
  const turns=[{prompt:'inspect',answer:'More remains.'}];
  for(const status of ['interrupted','pending_approval','failed','step_limit']) expect(mode.next(turns,status)).toBeUndefined();
  expect(mode.next([{prompt:'inspect',answer:'Which project?'}],'completed')).toBeUndefined();
  expect(mode.next(Array(9).fill(turns[0]),'completed')).toBeUndefined();
  expect(plugin.next).not.toHaveBeenCalled();
  plugin.next.mockReturnValueOnce({message:'continue'}).mockReturnValueOnce({message:'inspect'});
  expect(mode.next(turns,'completed')).toBe('continue');
  expect(mode.next(turns,'completed')).toBeUndefined();
});
it('accepts explicit labels without forwarding misspellings as chat',()=>{
  const {mode}=fixture();
  for(const input of ['/mode Auto','/mode Plan','/mode bypass permissions','/mode manual','/mode Echo Autopilot','/autopilot off']) expect(mode.command(input)).toBe(true);
  expect(mode.current).toBe('manual');
  expect(()=>mode.command('/mode not-a-mode')).toThrow();
  expect(mode.command('please /mode auto')).toBe(false);
});

it('stops before executing a declined read, and bypass only stages an edit',async()=>{
  const {runTurn}=await import('../src/code/agent.js');
  const {Workspace}=await import('../src/code/workspace.js');
  const {SessionStore}=await import('../src/code/sessions.js');
  const {mkdtempSync,rmSync,existsSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const root=mkdtempSync(join(tmpdir(),'modes-'));
  try {
    const store=new SessionStore(join(root,'.state')),workspace=new Workspace(root,[store.directory]);
    const sessionId=store.create(workspace.root,'test').id;
    const read=vi.spyOn(workspace,'read');
    const prompt='Inspect this repo';
    const denied=await runTurn({workspace,store,sessionId,prompt,mode:'propose',
      model:{next:async()=>({action:'read',path:'private.txt'})},authorizeAction:async()=>false});
    expect(denied.status).toBe('interrupted');
    expect(read).not.toHaveBeenCalled();
    const staged=await runTurn({workspace,store,sessionId,prompt:'Prepare an edit',mode:'propose',
      model:{next:async()=>({action:'propose',path:'note.txt',content:'hello'})},
      authorizeAction:action=>allowedAction('bypass-permissions',action,async()=>false)});
    expect(staged.status).toBe('pending_approval');
    expect(existsSync(join(root,'note.txt'))).toBe(false);
  } finally {rmSync(root,{force:true,recursive:true});}
});

it('keeps a refused Plan proposal recoverable without staging it or asking',async()=>{
  const {runTurn}=await import('../src/code/agent.js');
  const {Workspace}=await import('../src/code/workspace.js');
  const {SessionStore}=await import('../src/code/sessions.js');
  const {mkdtempSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const root=mkdtempSync(join(tmpdir(),'plan-read-'));
  try {
    const store=new SessionStore(join(root,'.state')),workspace=new Workspace(root,[store.directory]);
    const sessionId=store.create(workspace.root,'test').id;
    const stage=vi.spyOn(workspace,'propose'), ask=vi.fn(async()=>false);
    const model={next:vi.fn().mockResolvedValueOnce({action:'propose',path:'note.txt',content:'change'})
      .mockResolvedValueOnce({action:'final',content:'Inspect the affected file first.'})};
    const result=await runTurn({workspace,store,sessionId,prompt:'Plan this edit',mode:'read-only',model,authorizeAction:ask});
    expect(result.status).toBe('completed');
    expect(result.pending).toBe(0);
    expect(stage).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
    expect(model.next.mock.calls[1][0].at(-1).content).toContain('Read-only task mode refuses');
    expect(model.next.mock.calls[1][0][0].content).toContain('Shift+Tab');
  }finally{rmSync(root,{recursive:true,force:true});}
});
it('accepts a paste burst as one operator request through readline, and stops on cancellation',async()=>{
  const {createInterface}=await import('node:readline/promises');
  const {PassThrough}=await import('node:stream');
  const {taskBlock}=await import('../src/code/modes.js');
  const input=new PassThrough(),output=new PassThrough();
  const prompt=createInterface({input,output,terminal:true});
  const {plugin,mode}=fixture();
  const stop=new AbortController();
  try {
    mode.select('echo-autopilot');
    const opening=nextPrompt(mode,prompt,input,stop.signal);
    input.write('/tasks\r');
    expect(await opening).toBe('/tasks');
    const pasted=taskBlock(prompt,stop.signal);
    input.write('Inspect the docs\r\nRun the tests\r\n/end\r\n');
    const request=await pasted;
    expect(request).toBe('Inspect the docs\nRun the tests');
    plugin.next.mockReturnValue({message:'continue the tests'});
    const turns=[{prompt:request,answer:'- [x] Inspect the docs\n- [ ] Run the tests'}];
    expect(mode.next(turns,'completed')).toBe('continue the tests');
    expect(plugin.next).toHaveBeenCalledWith(turns);
    const cancelled=taskBlock(prompt,stop.signal);
    input.write('never submit\r/cancel\r');
    expect(await cancelled).toBe('');
    const interrupt=taskBlock(prompt,stop.signal);
    stop.abort();
    expect(await interrupt).toBe('');
    expect(prompt.listenerCount('line')).toBe(0);
  }finally{prompt.close();input.destroy();output.destroy();}
});

it('Shift+Tab retains text and cursor position on a real terminal readline',async()=>{
  const {createInterface}=await import('node:readline/promises');
  const {PassThrough}=await import('node:stream');
  const input=new PassThrough(),output=new PassThrough();
  const prompt=createInterface({input,output,terminal:true});
  const {mode}=fixture();
  const stop=new AbortController();
  try {
    const answer=nextPrompt(mode,prompt,input,stop.signal);
    input.write('draft lead');
    input.write('\x1b[D');
    const position=prompt.cursor;
    expect(position).toBe(9);
    for(let i=0;i<5;i++){
      input.write('\x1b[Z');
      expect(prompt.line).toBe('draft lead');
      expect(prompt.cursor).toBe(position);
    }
    expect(mode.current).toBe('plan');
    // A keystroke and Enter arrive separately. Node 20 treats one combined
    // X+CR buffer as a paste at the end of the line even without a mode switch.
    input.write('X');
    expect(prompt.line).toBe('draft leaXd');
    input.write('\r');
    expect(await answer).toBe('draft leaXd');
  }finally{stop.abort();prompt.close();input.destroy();output.destroy();}
});
it('shows the last argument of a long Manual batch, and refuses hidden text',async()=>{
  const calls=[{tool:'echo_services',args:{operation:'ecf',query:'x'.repeat(495)}},
    {tool:'echo_cli',args:{operation:'plan',query:'Exact-End-ID'}}];
  const ask=vi.fn(async(_summary:string)=>true);
  expect(await allowedAction('manual',{action:'tools',calls},ask)).toBe(true);
  expect(ask.mock.calls[0][0]).toContain(JSON.stringify(calls));
  await expect(allowedAction('manual',{action:'read',path:'a\u202eb'},ask)).rejects.toThrow('withheld');
  expect(ask).toHaveBeenCalledOnce();
});
it('keeps Plan read-only when stopping an already inactive governor',()=>{
  const {mode}=fixture();
  for(const command of ['/autopilot off','/autopilot stop']){
    expect(mode.command(command)).toBe(true);
    expect(mode.current).toBe('plan');
    expect(mode.task).toBe('read-only');
  }
});
