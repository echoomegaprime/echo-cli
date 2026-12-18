import test from 'node:test';
import assert from 'node:assert/strict';
import {submitter} from './submit.mjs';

function harness(){
 const log=[];let finish,fail,generation=0,hidden=false;
 const post=()=>new Promise((ok,no)=>{finish=ok;fail=no});
 const sub=submitter({post,generation:()=>generation,hidden:()=>hidden,
  open:id=>log.push(['open',id]),sending:v=>log.push(['sending',v]),notice:m=>log.push(['notice',m]),
  warn:m=>log.push(['warn',m]),refresh:()=>log.push(['refresh'])});
 return {log,sub,finish:v=>finish(v),fail:e=>fail(e),move:()=>generation++,hide:()=>{hidden=true}};
}
const run='run_'+'a'.repeat(32);

test('an accepted run opens when the page was not reset',async()=>{
 const h=harness(),done=h.sub.start('q');
 h.finish({run_id:run});await done;
 assert.deepEqual(h.log.at(-1),['open',run]);
});
test('a reset during submit keeps it in flight, then reports it and refreshes history',async()=>{
 const h=harness(),done=h.sub.start('q');
 h.move();assert.equal(h.sub.busy(),true);
 await h.sub.start('again');
 assert.equal(h.log.filter(x=>x[0]==='sending'&&x[1]).length,1);
 h.finish({run_id:run});await done;
 assert.equal(h.sub.busy(),false);
 assert.ok(h.log.some(x=>x[0]==='refresh'));
 assert.ok(h.log.some(x=>x[0]==='notice'&&/submitted/.test(x[1])));
 assert.ok(!h.log.some(x=>x[0]==='open'));
});
test('a failure after a reset is still reported, and a hidden page does not refresh',async()=>{
 const h=harness(),done=h.sub.start('q');
 h.move();h.hide();h.fail(Error('boom'));await done;
 assert.ok(h.log.some(x=>x[0]==='notice'&&/could not be confirmed/.test(x[1])));
 assert.ok(!h.log.some(x=>x[0]==='refresh'));
 assert.equal(h.sub.busy(),false);
});
