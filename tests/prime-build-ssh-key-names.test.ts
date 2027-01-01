import {describe,expect,it} from 'vitest';
import {mkdtempSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {BuildRunner,spawnBuild,type BuildCommand} from '../src/prime/build.js';

const id='c'.repeat(32);

async function setup(staged:string, calls:string[][]) {
 const root=mkdtempSync(join(tmpdir(),'prime-build-ssh-')),workspace=join(root,id),state=join(root,'.echo-build-state');
 mkdirSync(state);mkdirSync(workspace,{recursive:true});
 const run=async(command:BuildCommand)=>{const child=spawnBuild(command,workspace,{...process.env,GIT_CONFIG_NOSYSTEM:'1'});child.stderr?.resume();await new Promise<void>((resolve,reject)=>child.once('close',code=>code===0?resolve():reject(new Error(command.cmd+' failed'))));};
 await run({cmd:'git',args:['init','--initial-branch=main']});
 await run({cmd:'git',args:['config','fixture.login','echoomegaprime']});
 await run({cmd:'git',args:['config','fixture.private','true']});
 for(const name of staged.split('\0').filter(Boolean)){const file=join(workspace,name);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,'ordinary');}
 await run({cmd:'git',args:['add','.']});
 const now=new Date().toISOString();
 writeFileSync(join(state,id+'.json'),JSON.stringify({build_id:id,title:'SSH names',prompt:'hello',engine:'gpt',status:'hibernated',workspace,preview:{port:8400,url:''},log:[],created_at:now,updated_at:now}));
 const launch=(command:BuildCommand,cwd:string,env:NodeJS.ProcessEnv)=>{
  calls.push([command.cmd,...command.args]);
  if(command.cmd==='gh'&&command.args[0]==='api'&&command.args[1]==='user')return spawnBuild({cmd:'git',args:['config','--get','fixture.login']},cwd,env);
  if(command.cmd==='git'&&command.args[0]==='diff')return spawnBuild(command,cwd,env);
  if(command.cmd==='git'&&command.args.includes('commit'))return spawnBuild(command,cwd,env);
  if(command.cmd==='gh'&&command.args[0]==='api'&&command.args[1]?.includes('/commits/'))return spawnBuild({cmd:'git',args:['rev-parse','HEAD']},cwd,env);
  if(command.cmd==='gh'&&command.args[0]==='api'&&command.args[1]?.startsWith('repos/'))return spawnBuild({cmd:'git',args:['config','--get','fixture.private']},cwd,env);
  let output='';
  if(command.cmd==='gh'&&command.args[0]==='api'&&command.args.includes('user'))output='echoomegaprime';
  if(command.cmd==='git'&&command.args[0]==='branch')return spawnBuild(command,cwd,env);
  if(command.cmd==='git'&&command.args[0]==='rev-parse'&&command.args[1]==='HEAD')return spawnBuild(command,cwd,env);
  return spawnBuild({cmd:process.execPath,args:['-e','process.stdout.write(process.argv[1])',output+'\n']},cwd,env);
 };
 return {root,launch};
}

describe('BuildRunner SSH private key staged names',()=>{
 it.each(['id_ed25519','id_ecdsa','id_dsa','id_rsa','deploy/id_ed25519','id_ecdsa_github'])('rejects staged %s before commit or repository creation',async name=>{
  const calls:string[][]=[],test=await setup(name+'\0',calls),runner=new BuildRunner({root:test.root,engines:['gpt']},{launch:test.launch});
  try {
   await expect(runner.repository(id,{confirm:true})).rejects.toMatchObject({status:400});
   expect(runner.get(id).repo).toBeUndefined();
   expect(calls.some(call=>call.includes('commit'))).toBe(false);
   expect(calls.some(call=>call[0]==='gh'&&call[1]==='repo')).toBe(false);
  } finally {await runner.close();rmSync(test.root,{recursive:true,force:true});}
 });

 it('accepts ordinary names that only resemble SSH key names',async()=>{
  const calls:string[][]=[],test=await setup('src/id_card.ts\0docs/ed25519-notes.md\0src/grid_dsa.ts\0',calls),runner=new BuildRunner({root:test.root,engines:['gpt']},{launch:test.launch});
  try {
   await expect(runner.repository(id,{confirm:true})).resolves.toEqual({url:'https://github.com/echoomegaprime/echo-build-ssh-names-'+id.slice(0,8),branch:'main'});
   expect(calls.some(call=>call.includes('commit'))).toBe(true);
   expect(calls.some(call=>call[0]==='gh'&&call[1]==='repo')).toBe(true);
  } finally {await runner.close();rmSync(test.root,{recursive:true,force:true});}
 });
});
