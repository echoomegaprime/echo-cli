import { it, expect, vi } from 'vitest';
import { TerminalDesk, builderCommand, displayResult } from '../src/code/terminal.js';

function fixture() {
  const crew = {
    probe: vi.fn(() => ['claude','codex','qcoder','muse'].map(provider => ({provider,available:true}))),
    list: vi.fn(() => []), start: vi.fn((provider, task) => ({provider, task, state:'starting'})),
    output: vi.fn(() => 'result'), stop: vi.fn(), status: vi.fn(), close: vi.fn(),
  };
  const services = {read:vi.fn(), command:vi.fn(), close:vi.fn()};
  const github = {command:vi.fn(), close:vi.fn()};
  const desk = new TerminalDesk(crew, services, github);
  return { desk, crew, services, github };
}

it('keeps plain turns offline and help independent of all brokers',async()=>{
  const {desk,crew,services,github} = fixture();
  expect(await desk.route('please /crew start claude -- test')).toBeUndefined();
  expect(await desk.route('/desk')).toMatchObject({ok:true});
  expect(crew.probe).not.toHaveBeenCalled();
  expect(services.command).not.toHaveBeenCalled();
  expect(github.command).not.toHaveBeenCalled();
  await desk.close();
  for(const client of [crew,services,github]) expect(client.close).toHaveBeenCalledOnce();
});

it('runs one validated group, preserves task text and returns results only on request',async()=>{
  const {desk,crew} = fixture();
  expect(await desk.route('/crew start claude:2 qcoder codex -- audit -- flags')).toMatchObject({ok:true});
  expect(crew.start.mock.calls).toEqual(['claude','claude','qcoder','codex'].map(p=>[p,'audit -- flags']));
  expect(crew.output).not.toHaveBeenCalled();
  expect(await desk.route('/crew output qcoder-1')).toMatchObject({untrusted:true,output:'result'});
  await desk.route('/crew stop qcoder-1');
  expect(crew.stop).toHaveBeenCalledWith('qcoder-1');
});
it('fails before starting any job on malformed, over-capacity, missing or scripted requests',async()=>{
  const {desk,crew} = fixture();
  for (const args of ['codex muse:0','codex bash','claude:5','codex:4 claude','codex:1.2','claude:bad']) {
    expect(await desk.route('/crew start '+args+' -- test')).toMatchObject({ok:false});
  }
  crew.list.mockReturnValueOnce([{state:'running'}]);
  expect(await desk.route('/crew start muse:4 -- inspect')).toMatchObject({ok:false});
  expect(await desk.route('/crew start claude -- inspect',undefined,true)).toMatchObject({ok:false});
  crew.probe.mockReturnValueOnce([{provider:'muse',available:true}]);
  expect(await desk.route('/crew start muse claude -- inspect')).toMatchObject({ok:false});
  expect(crew.start).not.toHaveBeenCalled();
});
it('routes only named reads with exact ids and refuses a default plan substituted by the server',async()=>{
  const {desk,services} = fixture();
  services.read.mockResolvedValue({selected:{id:'other'}});
  expect(await desk.route('/tracker plan P13')).toMatchObject({ok:false});
  expect(services.read).toHaveBeenLastCalledWith('echo.buildtracker.panel',{plan_id:'P13'},undefined);
  services.read.mockResolvedValue({selected:{id:'P13',current_gate:'test',blockers:['review'],unrelated:'omit'}});
  const plan = await desk.route('/tracker plan P13');
  expect(plan).toMatchObject({ok:true,plan:{current_gate:'test',blockers:['review']}});
  expect(JSON.stringify(plan)).not.toContain('omit');
  services.read.mockResolvedValue({plans:[{id:'x',name:'ab'},{id:'y',name:'Build Tracker'}]});
  expect(await desk.route('/tracker plans tracker')).toMatchObject({plans:[{id:'y'}]});
  await desk.route('/hephaestion queue');
  expect(services.read).toHaveBeenLastCalledWith('echo.forgeplugin.hephaestion.list_queue',{limit:10,offset:0},undefined);
  await desk.route('/certforge verify run-2');
  expect(services.read).toHaveBeenLastCalledWith('echo.certforge.verify',{run_id:'run-2'},undefined);
  services.read.mockClear();
  for(const line of ['/certforge verify ../x','/tracker update a','/hephaestion cancel','/certforge sign run-2']) {
    expect(await desk.route(line)).toMatchObject({ok:false});
  }
  expect(services.read).not.toHaveBeenCalled();
});
it('never counts omitted or malformed rows as tracker plans',async()=>{
  const {desk,services}=fixture();
  services.read.mockResolvedValue({plans:[{id:'p1',name:'real'},null,{},'…[54 more items omitted]']});
  const reply=await desk.route('/tracker plans');
  expect(reply).toMatchObject({ok:true,partial:true,truncated:true,count:1,plans:[{id:'p1'}]});
  expect(JSON.stringify(reply)).not.toContain('omitted');
  expect(await desk.route('/tracker plans missing')).toMatchObject({partial:true,truncated:true,count:0,plans:[]});
});
it('separates GitHub Autonomy and SDK command channels and never replays failures',async()=>{
  const {desk,services,github} = fixture();
  github.command.mockResolvedValue({ok:false,reason:'unavailable'});
  expect(await desk.route('/github status')).toMatchObject({reason:'unavailable'});
  expect(services.command).not.toHaveBeenCalled();
  services.command.mockRejectedValue(new Error('scope denied'));
  expect(await desk.route('/nexus')).toMatchObject({ok:false,reason:'scope denied'});
  expect(services.command).toHaveBeenCalledOnce();
  expect(github.command).toHaveBeenCalledOnce();
});
it('maps only 1-4 builders to the existing Finisher and sanitizes terminal output',()=>{
  expect(builderCommand('/builders')).toBe('/finisher agents');
  expect(builderCommand('/builders 4')).toBe('/finisher agents 4');
  expect(builderCommand('/builders 4 extra')).toBeUndefined();
  expect(builderCommand('/builders 0')).toBeUndefined();
  expect(displayResult({ok:true,output:'a\u001b[2Jb\u202e'})).toContain('ab');
  expect(displayResult({ok:false,reason:'denied'},true)).toContain('\u001b[31m');
});

it('keeps adviser requests in the interactive terminal, apart from model tools and scripts',async()=>{
  const {desk,crew,services}=fixture();
  const advice=vi.fn().mockResolvedValue(JSON.stringify({modelUsage:{'claude-fable-5-2':{outputTokens:2}},is_error:false,result:'Check tests.'}));
  Object.assign(crew,{advice});
  expect(await desk.route('/ADVISEFABLE Review the tests')).toMatchObject({ok:true,output:'Check tests.'});
  expect(await desk.route('/ADVISEASTRA Review the tests',undefined,true)).toMatchObject({ok:false});
  expect(await desk.route('/ADVISERSWARM')).toMatchObject({ok:false});
  expect(await desk.route('/adviseinvalid wrong target')).toMatchObject({ok:false});
  expect(advice).toHaveBeenCalledOnce();
  expect(services.command).not.toHaveBeenCalled();
});
