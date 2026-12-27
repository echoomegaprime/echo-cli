import {afterEach,describe,expect,it,vi} from 'vitest';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BuildRunner} from '../src/prime/build.js';

const dirs:string[]=[],runners:BuildRunner[]=[];
afterEach(async()=>{
 vi.useRealTimers();
 while(runners.length)await runners.pop()!.close();
 while(dirs.length)rmSync(dirs.pop()!,{recursive:true,force:true});
});
function directory(){
 const dir=mkdtempSync(join(tmpdir(),'prime-build-order-'));dirs.push(dir);return dir;
}
function open(root:string){
 const launch=()=>{throw new Error('No process is started in this test');};
 const runner=new BuildRunner({root,engines:['gpt']},{launch});runners.push(runner);return runner;
}
function save(root:string,id:string,title:string,times:{created_at?:string;updated_at:string},
 status='hibernated'){
 const state=join(root,'.echo-build-state'),workspace=join(root,id);
 mkdirSync(state,{recursive:true});mkdirSync(workspace);
 const preview={port:0,url:'/api/prime/build/'+id+'/preview/'};
 const record={build_id:id,title,prompt:'hello',engine:'gpt',status,workspace,preview,log:[]};
 writeFileSync(join(state,id+'.json'),JSON.stringify({...record,...times}));
}
const day=(n:number)=>'2026-03-0'+n+'T10:00:00.000Z';
const titles=(runner:BuildRunner)=>runner.list().builds.map(b=>b.title);

describe('Echo Build list order',()=>{
 it('lists saved builds newest first by created_at after each restart',async()=>{
  const root=directory();
  // Neither the ids nor updated_at follow the order of creation.
  save(root,'c'.repeat(32),'first',{created_at:day(1),updated_at:day(9)});
  save(root,'a'.repeat(32),'fourth',{created_at:day(4),updated_at:day(6)},'failed');
  save(root,'d'.repeat(32),'second',{created_at:day(2),updated_at:day(8)},'failed');
  save(root,'b'.repeat(32),'third',{created_at:day(3),updated_at:day(7)});
  const expected=['fourth','third','second','first'],opened=open(root);
  expect(titles(opened)).toEqual(expected);
  for(const build of opened.list().builds){
   expect(build.log_count).toBe(0);expect(build.log).toBeUndefined();
  }
  expect(opened.list().builds[0]).toMatchObject({
   build_id:'a'.repeat(32),status:'failed',created_at:day(4),updated_at:day(6),
  });
  await opened.close();
  expect(titles(open(root))).toEqual(expected);
 });

 it('still lists a saved build without a creation time, as the oldest',()=>{
  const root=directory();
  save(root,'f'.repeat(32),'undated',{updated_at:day(9)});
  save(root,'a'.repeat(32),'dated',{created_at:day(1),updated_at:day(1)});
  expect(titles(open(root))).toEqual(['dated','undated']);
 });

 it('keeps the order of builds created in the same millisecond across a restart',async()=>{
  const root=directory(),names=['one','two','three','four','five','six'];
  save(root,'e'.repeat(32),'saved',{created_at:day(1),updated_at:day(1)});
  vi.useFakeTimers({toFake:['Date'],now:Date.parse(day(5))});
  const runner=open(root);
  for(const title of names)await runner.create({title,prompt:'hello'});
  const expected=[...names].reverse().concat('saved');
  expect(titles(runner)).toEqual(expected);
  await runner.close();
  const reopened=open(root);
  expect(titles(reopened)).toEqual(expected);
  expect(new Set(reopened.list().builds.map(b=>b.created_at)).size).toBe(expected.length);
 },30000);
});
