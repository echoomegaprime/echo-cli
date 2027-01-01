import {describe,expect,it,vi} from 'vitest';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {createServer,type AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BuildRunner,spawnBuild} from '../src/prime/build.js';

const id='e'.repeat(32),base='/api/prime/build/'+id+'/preview/';
const url='https://fixture.vercel.app';
const deployed={target:'vercel',status:'deployed',url};
const APP=`require('node:http').createServer((q,r)=>{
 if(q.url==='/exit')r.end('bye',()=>process.exit(0));else r.end('Hello');
}).listen(Number(process.env.PORT),'0.0.0.0');`;
/** Stands in for vercel deploy: prints the address once the workspace holds a release file. */
const DEPLOY=`const timer=setInterval(()=>{
 if(!require('node:fs').existsSync('release'))return;
 clearInterval(timer);console.log('${url}');
},20);`;

async function freePort() {
 const server=createServer();
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const {port}=server.address() as AddressInfo;
 await new Promise<void>(resolve=>server.close(()=>resolve()));
 return port;
}

/** A saved build revived to running with a real preview server; only vercel is answered here. */
async function fixture() {
 const root=mkdtempSync(join(tmpdir(),'prime-build-deploy-exit-'));
 const workspace=join(root,id),state=join(root,'.echo-build-state');
 mkdirSync(join(workspace,'.vercel'),{recursive:true});mkdirSync(state);
 writeFileSync(join(workspace,'app.cjs'),APP);
 writeFileSync(join(workspace,'startup.sh'),'#!/bin/sh\nset -eu\nexec node app.cjs\n');
 writeFileSync(join(workspace,'.vercel','project.json'),
  JSON.stringify({orgId:'team_fixture',projectId:'prj_fixture'}));
 const now=new Date().toISOString(),port=await freePort();
 writeFileSync(join(state,id+'.json'),JSON.stringify({
  build_id:id,title:'Deploy app',prompt:'hello',engine:'gpt',status:'hibernated',workspace,
  preview:{port,url:''},log:[],created_at:now,updated_at:now,
 }));
 const calls:string[]=[];
 const launch:typeof spawnBuild=(command,cwd,env)=>{
  if(command.cmd!=='vercel')return spawnBuild(command,cwd,env);
  calls.push(command.args[0]);
  const script=command.args[0]==='whoami'?'console.log("fixture-account")':DEPLOY;
  return spawnBuild({cmd:process.execPath,args:['-e',script]},cwd,env);
 };
 const runner=new BuildRunner({root,engines:['gpt'],deploy:{vercel:true}},
  {launch,ports:[port],readyMs:12000,qa:async()=>{}});
 const revive=async()=>{await runner.revive(id);return (await runner.idle(id)).status;};
 const deploy=()=>runner.deploy(id,{target:'vercel',confirm:true,
  targetRef:runner.deploymentPlan(id,'vercel').targetRef});
 const release=()=>writeFileSync(join(workspace,'release'),'');
 /** Ends the preview server while the deploy command runs, then lets that command succeed. */
 const exitDuringDeploy=async()=>{
  const result=deploy();
  await vi.waitFor(()=>expect(calls).toContain('deploy'),{timeout:10000});
  await fetch('http://127.0.0.1:'+port+'/exit').catch(()=>undefined);
  await vi.waitFor(()=>expect(runner.get(id).status).toBe('failed'),{timeout:10000});
  release();
  return result;
 };
 const end=async()=>{await runner.close();rmSync(root,{recursive:true,force:true});};
 return {runner,revive,deploy,release,exitDuringDeploy,end};
}

describe('BuildRunner preview exit during a Vercel deploy',()=>{
 it('keeps the build failed and still reports the returned address',async()=>{
  const f=await fixture();
  try {
   expect(await f.revive()).toBe('running');
   expect(await f.exitDuringDeploy()).toEqual(deployed);
   const build=f.runner.get(id);
   expect(build.status).toBe('failed');
   expect(build.log.some(row=>row.message.includes('Vercel returned '+url))).toBe(true);
   await expect(f.runner.preview(id,'',base)).rejects.toMatchObject({status:409});
  } finally {await f.end();}
 },30000);

 it('can be revived directly and deployed again',async()=>{
  const f=await fixture();
  try {
   expect(await f.revive()).toBe('running');
   await f.exitDuringDeploy();
   expect(await f.revive()).toBe('running');
   expect(await f.deploy()).toEqual(deployed);
   expect(f.runner.get(id).status).toBe('deployed');
  } finally {await f.end();}
 },30000);

 it('marks the build deployed while the preview server stays alive',async()=>{
  const f=await fixture();
  try {
   expect(await f.revive()).toBe('running');
   f.release();
   expect(await f.deploy()).toEqual(deployed);
   expect(f.runner.get(id).status).toBe('deployed');
  } finally {await f.end();}
 },30000);
});
