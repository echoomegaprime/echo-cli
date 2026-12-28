import {describe,expect,it} from 'vitest';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BuildRunner,type BuildCommand} from '../src/prime/build.js';
import type {ChildProcess} from 'node:child_process';

const id='a'.repeat(32),sha='b'.repeat(40);

function output(stdout:string,warning=true,code=0) {
 return {stdout,stderr:warning?'sample warning\n':'',code};
}
function child(result:ReturnType<typeof output>) {
 const process=new EventEmitter() as EventEmitter&{stdout:PassThrough;stderr:PassThrough;stdin:PassThrough;pid?:number};
 process.stdout=new PassThrough();process.stderr=new PassThrough();process.stdin=new PassThrough();
 queueMicrotask(()=>{process.stdout.end(result.stdout);process.stderr.end(result.stderr);process.emit('close',result.code);});
 return process as unknown as ChildProcess;
}

async function fixture(staged:string,warningCommands=new Set<string>(['all']),login='echoomegaprime') {
 const root=mkdtempSync(join(tmpdir(),'prime-build-warnings-')),workspace=join(root,id),state=join(root,'.echo-build-state');
 mkdirSync(workspace,{recursive:true});mkdirSync(join(workspace,'.git'));mkdirSync(state);
 const now=new Date().toISOString();
 writeFileSync(join(state,id+'.json'),JSON.stringify({build_id:id,title:'Warning app',prompt:'hello',engine:'gpt',status:'hibernated',workspace,preview:{port:8400,url:''},log:[],created_at:now,updated_at:now}));
 const calls:string[][]=[];
 const launch=(command:BuildCommand,cwd:string,env:NodeJS.ProcessEnv)=>{
  calls.push([command.cmd,...command.args]);
  const key=command.cmd==='gh'&&command.args[0]==='api'&&command.args[1]==='user'?'account':
   command.cmd==='git'&&command.args[0]==='diff'?'staged':
   command.cmd==='git'&&command.args[0]==='branch'?'branch':
   command.cmd==='git'&&command.args[0]==='rev-parse'&&command.args[1]==='HEAD'?'commit-id':
   command.cmd==='gh'&&command.args[0]==='api'&&command.args[1]?.includes('/commits/')?'pushed-commit':
   command.cmd==='gh'&&command.args[0]==='api'&&command.args[1]?.startsWith('repos/')?'visibility':'other';
  const warn=warningCommands.has('all')||warningCommands.has(key);
  if(command.cmd==='git'&&command.args[0]==='diff')return child(output(staged,warn));
  if(command.cmd==='git'&&command.args[0]==='rev-parse'&&command.args[1]==='--verify')return child(output('',warn,1));
  if(command.cmd==='git'&&command.args[0]==='branch')return child(output('main',warn));
  if(command.cmd==='git'&&command.args[0]==='rev-parse')return child(output(sha,warn));
  if(command.cmd==='gh'&&command.args[0]==='api'&&command.args[1]==='user')return child(output(login,warn));
  if(command.cmd==='gh'&&command.args[0]==='api'&&command.args[1]?.includes('/commits/'))return child(output(sha,warn));
  if(command.cmd==='gh'&&command.args[0]==='api')return child(output('true',warn));
  return child(output('',warn));
 };
 return {root,runner:new BuildRunner({root,engines:['gpt']},{launch}),calls};
}

describe('BuildRunner command stdout and stderr separation',()=>{
 it('uses stdout answers while retaining stderr warnings in the build log',async()=>{
  const f=await fixture('app.txt\0');
  try {
   await expect(f.runner.repository(id,{confirm:true})).resolves.toEqual({url:'https://github.com/echoomegaprime/echo-build-warning-app-'+id.slice(0,8),branch:'main'});
   expect(f.runner.get(id).repo).toEqual({url:'https://github.com/echoomegaprime/echo-build-warning-app-'+id.slice(0,8),branch:'main'});
   expect(f.runner.get(id).log.some(event=>event.message==='sample warning')).toBe(true);
  } finally {await f.runner.close();rmSync(f.root,{recursive:true,force:true});}
 });

 it.each(['.env\0app.txt\0','app.txt\0.env\0','deploy/id_rsa\0app.txt\0'])('rejects protected staged names despite a stderr warning: %s',async staged=>{
  const f=await fixture(staged);
  try {
   await expect(f.runner.repository(id,{confirm:true})).rejects.toMatchObject({status:400});
   expect(f.calls.some(call=>call.includes('commit'))).toBe(false);
   expect(f.calls.some(call=>call[0]==='gh'&&call[1]==='repo')).toBe(false);
  } finally {await f.runner.close();rmSync(f.root,{recursive:true,force:true});}
 });

 it('rejects warning-only staged output before commit or repository creation',async()=>{
  const f=await fixture('');
  try {
   await expect(f.runner.repository(id,{confirm:true})).rejects.toMatchObject({status:409});
   expect(f.calls.some(call=>call.includes('commit'))).toBe(false);
   expect(f.calls.some(call=>call[0]==='gh'&&call[1]==='repo')).toBe(false);
  } finally {await f.runner.close();rmSync(f.root,{recursive:true,force:true});}
 });

 it('refuses a different signed-in account before repository changes despite a warning',async()=>{
  const f=await fixture('app.txt\0',new Set(['account']),'other-account');
  try {
   await expect(f.runner.repository(id,{confirm:true})).rejects.toMatchObject({status:403});
   expect(f.calls).toHaveLength(1);
  } finally {await f.runner.close();rmSync(f.root,{recursive:true,force:true});}
 });
});
