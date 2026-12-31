import {describe,expect,it} from 'vitest';
import {EventEmitter,once} from 'node:events';
import {PassThrough} from 'node:stream';
import {setImmediate as tick} from 'node:timers/promises';
import {createServer,type AddressInfo} from 'node:net';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BuildRunner,type spawnBuild} from '../src/prime/build.js';
import type {ChildProcess} from 'node:child_process';

type Output='stdout'|'stderr';
const OMITTED='[oversized log line omitted]',HIDDEN='[REDACTED PRIVATE KEY]';
const long='x'.repeat(8001),half='x'.repeat(5000);
const [begin,end]=['BEGIN','END'].map(word=>`-----${word} PRIVATE KEY-----`);
const rest='\nsample body\n'+end+'\nafter\n';

async function freePort() {
 const server=createServer();server.listen(0,'0.0.0.0');await once(server,'listening');
 const {port}=server.address() as AddressInfo;
 server.close();await once(server,'close');
 return port;
}

/** Runs a build whose first command writes these chunks one at a time and then fails. */
async function logged(output:Output,chunks:string[]) {
 const launch=(()=>{
  const streams={stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()};
  const child=Object.assign(new EventEmitter(),streams);
  void (async()=>{
   await tick();
   for(const chunk of chunks){child[output].write(chunk);await tick();}
   const ended=Promise.all([once(child.stdout,'end'),once(child.stderr,'end')]);
   child.stdout.end();child.stderr.end();await ended;
   child.emit('close',1);
  })();
  return child as unknown as ChildProcess;
 }) as typeof spawnBuild;
 const root=mkdtempSync(join(tmpdir(),'prime-build-oversized-'));
 const runner=new BuildRunner({root,engines:['gpt']},{launch,ports:[await freePort()]});
 try {
  const build=await runner.create({title:'Notes app',prompt:'Create a small notes app'});
  expect((await runner.idle(build.build_id)).status).toBe('failed');
  return runner.log(build.build_id).events
   .filter(row=>row.event==='prime_build_'+output).map(row=>row.message);
 } finally {await runner.close();rmSync(root,{recursive:true,force:true});}
}

describe.each(['stdout','stderr'] as const)('oversized build log line on %s',output=>{
 it.each([
  ['passes the limit before its last part',['before\n',long,'last part\nafter\n']],
  ['passes the limit in its second part',['before\n'+half,half,'\nafter\n']],
  ['passes the limit several times',['before\n',long,long,long,'last part\nafter\n']],
  ['arrives in one chunk',['before\n'+long+'\nafter\n']],
 ])('leaves one marker in place when the line %s',async(_name,chunks)=>{
  expect(await logged(output,chunks)).toEqual(['before',OMITTED,'after']);
 });

 it('leaves one marker when the output ends without a line break',async()=>{
  expect(await logged(output,['before\n',long,'last part'])).toEqual(['before',OMITTED]);
 });

 it('leaves one marker for each oversized line',async()=>{
  expect(await logged(output,[long,'\n'+long,'\nafter\n'])).toEqual([OMITTED,OMITTED,'after']);
 });

 it('keeps ordinary lines that arrive in two chunks',async()=>{
  const chunks=['bef','ore\n',long,'last part\naf','ter\n'];
  expect(await logged(output,chunks)).toEqual(['before',OMITTED,'after']);
 });

 it.each([
  ['before the limit',[long+begin,'last part'+rest]],
  ['in the last part',[long,begin+rest]],
  ['split between chunks',[long+begin.slice(0,14),begin.slice(14)+rest]],
 ])('hides the key lines after a BEGIN marker %s',async(_name,chunks)=>{
  expect(await logged(output,['before\n',...chunks]))
   .toEqual(['before',HIDDEN,HIDDEN,HIDDEN,'after']);
 });

 it('logs the next line when the last part holds a whole key',async()=>{
  const chunks=[long,begin+'sample body'+end+'\nafter\n'];
  expect(await logged(output,chunks)).toEqual([HIDDEN,'after']);
 });
});
