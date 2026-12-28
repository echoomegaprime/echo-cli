import {describe,expect,it} from 'vitest';
import {mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BuildRunner,spawnBuild,type BuildCommand} from '../src/prime/build.js';

async function run(command:BuildCommand,cwd:string) {
 const child=spawnBuild(command,cwd,{...process.env,GIT_CONFIG_NOSYSTEM:'1'}),chunks:Buffer[]=[];
 child.stdout?.on('data',(chunk:Buffer)=>chunks.push(chunk));
 child.stderr?.resume();
 const code=await new Promise<number>(resolve=>child.once('close',value=>resolve(value??1)));
 if(code!==0)throw new Error(command.cmd+' failed');
 return Buffer.concat(chunks).toString();
}

async function fixture(history:'none'|'ordinary'|'protected'|'deleted',staged:'ordinary'|'protected'|'empty') {
 const root=await mkdtemp(join(tmpdir(),'echo-build-history-')),id='c'.repeat(32),workspace=join(root,id),state=join(root,'.echo-build-state');
 mkdirSync(workspace,{recursive:true});mkdirSync(state);
 await run({cmd:'git',args:['init','--initial-branch=main']},workspace);
 await run({cmd:'git',args:['config','fixture.login','echoomegaprime']},workspace);
 await run({cmd:'git',args:['config','fixture.private','true']},workspace);
 await run({cmd:'git',args:['config','fixture.output','fixture']},workspace);
 const commit=async(name:string,content:string)=>{writeFileSync(join(workspace,name),content);await run({cmd:'git',args:['add',name]},workspace);await run({cmd:'git',args:['-c','user.name=ECHO fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture']},workspace);};
 if(history==='ordinary')await commit('earlier.txt','ordinary');
 if(history==='protected'||history==='deleted')await commit('credentials.json','ordinary');
 if(history==='deleted'){await run({cmd:'git',args:['rm','credentials.json']},workspace);await run({cmd:'git',args:['-c','user.name=ECHO fixture','-c','user.email=fixture@example.invalid','commit','-m','remove fixture']},workspace);}
 if(staged==='ordinary')writeFileSync(join(workspace,'current.txt'),'ordinary');
 if(staged==='protected')writeFileSync(join(workspace,'credentials.json'),'ordinary');
 if(staged!=='empty')await run({cmd:'git',args:['add','.']},workspace);
 const headSha=history==='none'?'':(await run({cmd:'git',args:['rev-parse','HEAD']},workspace)).trim();
 const now=new Date().toISOString();writeFileSync(join(state,id+'.json'),JSON.stringify({build_id:id,title:'History fixture',prompt:'ordinary',engine:'gpt',status:'hibernated',workspace,preview:{port:8400,url:''},log:[],created_at:now,updated_at:now}));
 const calls:string[][]=[];
 const launch=(command:BuildCommand,cwd:string,env:NodeJS.ProcessEnv)=>{calls.push([command.cmd,...command.args]);if(command.cmd==='gh'){if(command.args[0]==='api'&&command.args[1]==='user')return spawnBuild({cmd:'git',args:['config','--get','fixture.login']},cwd,env);if(command.args.some(arg=>arg.includes('/commits/')))return spawnBuild({cmd:'git',args:['rev-parse','HEAD']},cwd,env);return spawnBuild({cmd:'git',args:['config','--get',command.args.some(arg=>arg.startsWith('repos/'))?'fixture.private':'fixture.output']},cwd,env);}return spawnBuild(command,cwd,env);};
 const runner=new BuildRunner({root,engines:['gpt']},{launch});
 return {root,id,runner,calls};
}

describe('BuildRunner repository history protection',()=>{
 it.each([['protected','ordinary'],['deleted','ordinary']])('rejects a protected file in %s history before commit or gh',async(history,staged)=>{
  const f=await fixture(history as 'protected'|'deleted',staged as 'ordinary');
  try{await expect(f.runner.repository(f.id,{confirm:true}),JSON.stringify(f.calls)).rejects.toMatchObject({status:400});expect(f.calls.some(c=>c.includes('commit'))).toBe(false);expect(f.calls.some(c=>c[0]==='gh'&&c[1]==='repo')).toBe(false);expect(f.runner.get(f.id).repo).toBeUndefined();}finally{await f.runner.close();rmSync(f.root,{recursive:true,force:true});}
 });
 it.each([['none','ordinary'],['ordinary','ordinary']])('creates a repository for %s history',async(history,staged)=>{
  const f=await fixture(history as 'none'|'ordinary',staged as 'ordinary');
  try{await expect(f.runner.repository(f.id,{confirm:true})).resolves.toEqual({url:expect.stringContaining('https://github.com/'),branch:'main'});expect(f.calls.some(c=>c[0]==='gh'&&c[1]==='repo')).toBe(true);}finally{await f.runner.close();rmSync(f.root,{recursive:true,force:true});}
 });
 it('still refuses protected staged names and empty staging',async()=>{
  for(const staged of ['protected','empty'] as const){const f=await fixture('ordinary',staged);try{await expect(f.runner.repository(f.id,{confirm:true})).rejects.toMatchObject({status:staged==='protected'?400:409});expect(f.calls.some(c=>c[0]==='gh'&&c[1]==='repo')).toBe(false);}finally{await f.runner.close();rmSync(f.root,{recursive:true,force:true});}}
 });
});
