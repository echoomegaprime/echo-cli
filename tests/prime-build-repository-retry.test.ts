import {describe,expect,it} from 'vitest';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BuildRunner,spawnBuild,type BuildCommand} from '../src/prime/build.js';

const id='d'.repeat(32);
const SAY='process.stdout.write(process.argv[1]);process.exitCode=Number(process.argv[2]);';
const repo={
 url:'https://github.com/echoomegaprime/echo-build-retry-app-'+id.slice(0,8),branch:'main',
};

/** Real local git; gh is answered here and its first repo create fails. */
async function fixture() {
 const root=mkdtempSync(join(tmpdir(),'prime-build-retry-'));
 const workspace=join(root,id),state=join(root,'.echo-build-state');
 mkdirSync(workspace);mkdirSync(state);
 const git=async(...args:string[])=>{
  const env={...process.env,GIT_CONFIG_NOSYSTEM:'1'};
  const child=spawnBuild({cmd:'git',args},workspace,env),chunks:Buffer[]=[];
  child.stdout?.on('data',(chunk:Buffer)=>chunks.push(chunk));child.stderr?.resume();
  const code=await new Promise(resolve=>child.once('close',resolve));
  if(code!==0)throw new Error('git '+args[0]+' failed');
  return Buffer.concat(chunks).toString().trim();
 };
 const stage=async(name:string)=>{
  writeFileSync(join(workspace,name),'ordinary');await git('add',name);
 };
 const commit=async(name:string)=>{
  await stage(name);
  await git('-c','user.name=ECHO fixture','-c','user.email=fixture@example.invalid',
   'commit','-m','fixture');
 };
 await git('init','--initial-branch=main');
 const now=new Date().toISOString();
 writeFileSync(join(state,id+'.json'),JSON.stringify({
  build_id:id,title:'Retry app',prompt:'hello',engine:'gpt',status:'hibernated',workspace,
  preview:{port:8400,url:''},log:[],created_at:now,updated_at:now,
 }));
 const creates:string[][]=[];
 const launch=({cmd,args}:BuildCommand,cwd:string,env:NodeJS.ProcessEnv)=>{
  if(cmd!=='gh')return spawnBuild({cmd,args},cwd,env);
  const say=(text:string,code=0)=>
   spawnBuild({cmd:process.execPath,args:['-e',SAY,text,String(code)]},cwd,env);
  if(args[0]==='api'&&args[1]==='user')return say('echoomegaprime');
  if(args[0]==='repo'&&args[1]==='create'){creates.push(args);return say('',+(creates.length<2));}
  if(creates.length<2)return say('',1);
  if(args[1].includes('/commits/'))return spawnBuild({cmd:'git',args:['rev-parse','HEAD']},cwd,env);
  return say('true');
 };
 const runner=new BuildRunner({root,engines:['gpt']},{launch});
 const attempt=()=>runner.repository(id,{confirm:true});
 const end=async()=>{await runner.close();rmSync(root,{recursive:true,force:true});};
 return {runner,creates,git,stage,commit,attempt,end};
}

describe('BuildRunner repository retry',()=>{
 it('retries the reviewed commit after gh repo create failed',async()=>{
  const f=await fixture();
  try {
   await f.stage('app.txt');
   await expect(f.attempt()).rejects.toMatchObject({status:502});
   expect(f.runner.get(id).repo).toBeUndefined();
   const head=await f.git('rev-parse','HEAD');
   await expect(f.attempt()).resolves.toEqual(repo);
   expect(f.runner.get(id).repo).toEqual(repo);
   expect(f.creates).toHaveLength(2);
   expect(f.creates.every(args=>args.includes('--private'))).toBe(true);
   expect(await f.git('rev-parse','HEAD')).toBe(head);
   expect(await f.git('ls-tree','--name-only','HEAD')).toBe('app.txt');
  } finally {await f.end();}
 });

 it('refuses an unstaged workspace whose commits came from no attempt',async()=>{
  const f=await fixture();
  try {
   await f.commit('earlier.txt');
   await expect(f.attempt()).rejects.toMatchObject({status:409});
   expect(f.creates).toHaveLength(0);
  } finally {await f.end();}
 });

 it.each([['credentials.json',400],['other.txt',409]] as const)(
  'refuses a retry after %s was committed on top',async(name,status)=>{
   const f=await fixture();
   try {
    await f.stage('app.txt');
    await expect(f.attempt()).rejects.toMatchObject({status:502});
    await f.commit(name);
    await expect(f.attempt()).rejects.toMatchObject({status});
    expect(f.creates).toHaveLength(1);
    expect(f.runner.get(id).repo).toBeUndefined();
   } finally {await f.end();}
  });
});
