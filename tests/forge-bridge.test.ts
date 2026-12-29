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
  expect(config.env).toBeUndefined();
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
