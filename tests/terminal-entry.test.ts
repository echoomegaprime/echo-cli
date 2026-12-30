import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

it('exposes the on-demand terminal in the main CLI without signing in',()=>{
  const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
  for (const args of [['desk'],['chat','--help']]) {
    const result=spawnSync(process.execPath,['--import','tsx',entry,'code',...args],{
      encoding:'utf8',timeout:process.platform==='win32'?60000:15000,env:{...process.env,ECHO_API_KEY:''},
    });
    expect(result.status,result.error?.message||result.stderr).toBe(0);
    expect(result.stdout).toContain(args[0]==='desk'?'/crew':'--echo-tools');
  }
},process.platform==='win32'?125000:35000);
