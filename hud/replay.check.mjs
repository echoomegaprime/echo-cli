import test from 'node:test';
import assert from 'node:assert/strict';
import * as replay from './replay.mjs';
const run={created_at:100,updated_at:140,done:true,execution_ledger:{calls:[
 {seat_id:'A',started_at:103,completed_at:110,status:'failed',output_tokens_observed:4},
 {seat_id:'B',started_at:115,completed_at:139,status:'completed'}
]},result:{answer:'final'},dissent:[{claim:'private until end'}],candidate:{trinity_views:[{}]}};
test('never reveals a future call, outcome, verdict or dissent when rewound',()=>{
 assert.equal(typeof replay.frame,'function');
 const view=replay.frame(run,5);
 assert.equal(view.calls.length,1);
 assert.equal(view.calls[0].status,'running');
 assert.equal(view.calls[0].output_tokens_observed,undefined);
 assert.equal(view.final,false);
 assert.equal(replay.frame(run,40).final,true);
 assert.equal(replay.frame(run,-10).calls.length,0);
});
test('parses split streaming events including CRLF and ignores heartbeats',()=>{
 assert.equal(typeof replay.events,'function');
 const seen=[];const push=replay.events(t=>seen.push(t));
 push(': ping\n\nevent: trace\r\ndata: {"done":');push('true}\r\n\r\n');
 assert.deepEqual(seen,[{done:true}]);
});
test('accepts trace frames up to the 16 MiB Prime forwards, and no more',()=>{
 const seen=[];const push=replay.events(t=>seen.push(t));
 push('event: trace\ndata: {"pad":"'+'x'.repeat(12*1024*1024)+'"}\n\n');
 assert.equal(seen.length,1);
 assert.throws(()=>replay.events(()=>{})('x'.repeat(16*1024*1024+1)),/too large/);
});
test('run history only navigates to a listed, well-formed run id',()=>{
 assert.equal(typeof replay.runPath,'function');
 const id='run_'+'a'.repeat(32),runs=[{run_id:id},{run_id:'run_NOT-HEX'}];
 assert.equal(replay.runPath(id,runs),'/swarm/run/'+id);
 assert.equal(replay.runPath('',runs),'/swarm');
 for(const hostile of ['javascript:alert(1)','//evil.example','../../admin','run_NOT-HEX',id+'?x=1'])
  assert.equal(replay.runPath(hostile,runs),'/swarm',hostile);
 assert.equal(replay.runPath(id,null),'/swarm');
});
