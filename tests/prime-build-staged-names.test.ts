import {describe,expect,it} from 'vitest';
import {mkdtempSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BuildRunner,spawnBuild,type BuildCommand} from '../src/prime/build.js';

describe('BuildRunner protected staged names',()=>{
 it('reads the complete NUL-delimited staged-name stream before committing',async()=>{
  const root=mkdtempSync(join(tmpdir(),'prime-build-staged-')),id='b'.repeat(32),workspace=join(root,id),calls:string[][]=[];
  mkdirSync(join(root,'.echo-build-state'));mkdirSync(join(workspace,'.git'),{recursive:true});
  const now=new Date().toISOString();
  writeFileSync(join(root,'.echo-build-state',id+'.json'),JSON.stringify({build_id:id,title:'Staged names',prompt:'hello',engine:'gpt',status:'hibernated',workspace,preview:{port:8400,url:''},log:[],created_at:now,updated_at:now}));
  try {
   const staged=Array.from({length:400},(_,i)=>'ordinary-'+i+'-'+('x'.repeat(35))+'.txt').concat('secrets-é.json').join('\0')+'\0';
   const launch=(command:BuildCommand,cwd:string,env:NodeJS.ProcessEnv)=>{
    calls.push([command.cmd,...command.args]);
    if(command.cmd==='git'&&command.args[0]==='diff')return spawnBuild({cmd:process.execPath,args:['-e',`process.stdout.write(${JSON.stringify(staged)})`]},cwd,env);
    if(command.cmd==='git'&&command.args[0]==='branch')return spawnBuild({cmd:process.execPath,args:['-e','process.stdout.write("main")']},cwd,env);
    if(command.cmd==='gh')return spawnBuild({cmd:process.execPath,args:['-e','process.stdout.write(process.argv[1])','echoomegaprime']},cwd,env);
    return spawnBuild(command,cwd,env);
   };
   const runner=new BuildRunner({root,engines:['gpt']},{launch});
   try {
    await expect(runner.repository(id,{confirm:true})).rejects.toMatchObject({status:400});
    expect(runner.get(id).repo).toBeUndefined();
    expect(calls.some(call=>call.includes('commit'))).toBe(false);
    expect(calls.some(call=>call[0]==='gh'&&call[1]==='repo')).toBe(false);
   } finally {await runner.close();}
  } finally {rmSync(root,{recursive:true,force:true});}
 });
});
