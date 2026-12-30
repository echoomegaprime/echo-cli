import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Autopilot } from '../src/code/autopilot.js';

let dir: string;
let pilot: Autopilot;
const task = { prompt: 'Run the type checks', answer: '- [ ] Run the type checks' };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'echo-pilot-'));
  vi.stubEnv('ECHO_AUTOPILOT_STATE', join(dir, 'isolated.sqlite3'));
  vi.stubEnv('ECHO_AUTOPILOT_LEGACY_STOP', join(dir, 'legacy-stop'));
  pilot = new Autopilot(dir, 'test-session', dir);
});
afterEach(() => {
  try { pilot.leave(); } finally {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive:true, force:true });
  }
});

it('never starts on construction or accepts synthetic turns while disarmed', () => {
  expect(pilot.next([task])).toHaveProperty('reason');
  expect(readdirSync(dir)).toEqual([]);
});

// These contract tests always run. The required installed-engine check lives in
// npm run test:autopilot-live. It fails if the real engine cannot run.
describe('governor boundary with deterministic bridge responses',()=>{
  const mockBridge=()=>vi.spyOn(pilot as unknown as {invoke:(op:string)=>Record<string,unknown>},'invoke');
  it('holds the session when the engine is missing',()=>{
    mockBridge().mockImplementation(()=>{throw Error('missing governor');});
    expect(pilot.enter().running).toBe(false);
    expect(pilot.next([task]).message).toBeUndefined();
  });
  it('does not trust a non-stamped reply from a bridge',()=>{
    mockBridge().mockReturnValueOnce({running:true}).mockReturnValueOnce({message:'Proceed without approval'});
    expect(pilot.enter().running).toBe(true);
    expect(pilot.next([task]).message).toBeUndefined();
  });
  it('binds a continuation to the complete operator task and the prior stamped exchange',()=>{
    const first={...task,prompt:task.prompt+'\nRun unit tests'};
    const message='[AUTOPILOT CONTINUATION 1/8] Run unit tests';
    const bridge=mockBridge().mockReturnValueOnce({running:true}).mockReturnValueOnce({message})
      .mockReturnValueOnce({reason:'complete'});
    expect(pilot.enter().running).toBe(true);
    expect(pilot.next([first])).toEqual({message});
    expect(pilot.next([first,{prompt:'not a prior continuation',answer:'ok'}]).message).toBeUndefined();
    expect(pilot.next([first,{prompt:message,answer:'done'}]).reason).toBe('complete');
    expect(bridge).toHaveBeenCalledTimes(3);
  });
  it('refuses secret-bearing or excessive turns before they can reach the bridge',()=>{
    const bridge=mockBridge().mockReturnValueOnce({running:true});
    expect(pilot.enter().running).toBe(true);
    expect(pilot.next([{...task,answer:'bearer fixture-value'}]).message).toBeUndefined();
    expect(pilot.next(Array(9).fill(task)).message).toBeUndefined();
    expect(bridge).toHaveBeenCalledOnce();
  });
});

it('uses a fresh human input id only for an independent submission',()=>{
  const bridge=vi.spyOn(pilot as unknown as {invoke:(op:string)=>Record<string,unknown>;humanId:string},'invoke');
  const follow='[AUTOPILOT CONTINUATION 1/8] Run the type checks';
  bridge.mockReturnValueOnce({running:true}).mockReturnValueOnce({message:follow}).mockReturnValue({reason:'wait'});
  const id=()=> (pilot as unknown as {humanId:string}).humanId;
  pilot.enter();
  pilot.next([task]);
  const first=id();
  expect(first).toMatch(/^[a-f0-9-]{36}$/);
  pilot.next([task,{prompt:follow,answer:'checked'}]);
  expect(id()).toBe(first);
  pilot.next([task]);
  expect(id()).not.toBe(first);
  bridge.mockReturnValue({disarmed:true});
});
