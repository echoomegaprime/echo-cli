import { it, expect, vi } from 'vitest';
import { isAbsolute } from 'node:path';
import { forgeBridge } from '../src/code/forge-bridge.js';
import { StdioMcp } from '../src/prime/stdio.js';
import { EchoServices } from '../src/code/echo-services.js';

it('pins FORGE on explicit demand, holds all query text out of argv and never falls back',async()=>{
  const config = forgeBridge();
  expect(isAbsolute(config.command)).toBe(true);
  expect(config.args.slice(-3)).toEqual(['forge','/usr/bin/node','/home/forge/prime-prod/app/dist/bridge/sdk-stdio.js']);
  expect(config.args).toEqual(expect.arrayContaining(['BatchMode=yes','StrictHostKeyChecking=yes','ClearAllForwardings=yes']));
  expect(Object.keys(config.env ?? {}).filter(k=>k!=='SSH_AUTH_SOCK')).toEqual([]);
  const connect=vi.spyOn(StdioMcp,'connect').mockRejectedValue(new Error('offline'));
  const desk = new EchoServices(undefined,true);
  try {
    expect(connect).not.toHaveBeenCalled();
    expect(await desk.command('/memory private-query')).toMatchObject({ok:false});
    expect(connect).toHaveBeenCalledExactlyOnceWith(config,12000);
    expect(await desk.command('/nexus')).toMatchObject({ok:false});
    expect(connect).toHaveBeenCalledTimes(2);
  } finally {desk.close();connect.mockRestore();}
});

it('allows a local POSIX agent for the pinned client without forwarding or copying unrelated variables',()=>{
  try {
    vi.stubEnv('SSH_AUTH_SOCK','/run/user/1000/agent.sock');
    vi.stubEnv('SSH_AGENT_PID','1234');
    const config=forgeBridge();
    expect(config.env).toEqual(process.platform==='win32' ? undefined : {SSH_AUTH_SOCK:'/run/user/1000/agent.sock'});
    expect(config.args).toContain('-a');
    expect(config.args).not.toContain('-A');
    for (const socket of [undefined,'relative.sock','/tmp/broken\nline']) {
      vi.stubEnv('SSH_AUTH_SOCK',socket);
      expect(forgeBridge().env).toBeUndefined();
    }
  } finally {vi.unstubAllEnvs();}
});
