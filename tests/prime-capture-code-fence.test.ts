import {describe,it,expect,vi} from 'vitest';
import {ContinuityClient,type ContinuityInvoker} from '../src/code/continuity.js';
import {EcfTools} from '../src/code/tools/ecf.js';
import {PrimeAutonomyHooks,replyCapture} from '../src/prime/autonomy-hooks.js';
import type {TurnResult} from '../src/code/agent.js';

const text=(...lines:string[])=>lines.join('\n');
const sample=text('```yaml','task: nightly-report','```');
const policy=text('~~~','decision: approve','~~~');

describe('reply capture and fenced code blocks',()=>{
 it.each([
  ['backticks','```','```'],
  ['backticks with a language','```yaml','```'],
  ['tildes','~~~','~~~'],
  ['tildes with a language','~~~yaml','~~~'],
  ['a longer closing fence','```','`````'],
  ['an indented fence','   ```yaml','   ```'],
  ['a fence on the line of a list mark','- ```yaml','  ```'],
  ['a fence on the line of a list number','1. ```yaml','   ```'],
 ])('ignores a matching line inside %s',(_name,open,close)=>{
  const lines=['Example:',open,'   task: nightly-report',close,'Done.'];
  expect(replyCapture(lines.join('\n'))).toBeUndefined();
  expect(replyCapture(lines.join('\r\n'))).toBeUndefined();
 });
 it.each(['task','todo','next step','decision','decided','we decided'])(
  'ignores the opening word %s in any letter case',word=>{
   for(const opening of [word,word.toUpperCase(),word[0].toUpperCase()+word.slice(1)]){
    expect(replyCapture(text('```',opening+': approve','```'))).toBeUndefined();
    expect(replyCapture(text('```','- '+opening+': approve','```'))).toBeUndefined();
   }
  });
 it.each([
  ['decision','Decision: use the broker'],
  ['task','Task: add tests'],
 ])('returns a real %s before, after and between code blocks',(kind,content)=>{
  expect(replyCapture(text(content,sample))).toEqual({kind,content});
  expect(replyCapture(text(sample,content))).toEqual({kind,content});
  expect(replyCapture(text(policy,content,sample))).toEqual({kind,content});
 });
 it.each([
  ['a shorter fence','````','```'],
  ['the other kind of fence','~~~','```'],
  ['a fence with a language','```','```yaml'],
  ['a much deeper fence','```','    ```'],
 ])('does not close a block at %s',(_name,fence,inner)=>{
  const block=text(fence,inner,'task: nightly-report',fence);
  expect(replyCapture(block)).toBeUndefined();
  expect(replyCapture(text(block,'Decision: use the broker')))
   .toEqual({kind:'decision',content:'Decision: use the broker'});
 });
 it('hides nothing behind inline code or a fence that never closes',()=>{
  const expected={kind:'task',content:'Task: add tests'};
  expect(replyCapture(text('```npm test```','Task: add tests','```sh','ls','```')))
   .toEqual(expected);
  expect(replyCapture(text('```','Task: add tests'))).toEqual(expected);
  expect(replyCapture(text('~~~',sample,'Task: add tests'))).toEqual(expected);
 });
 it('keeps the behavior of answers without a code block',()=>{
  expect(replyCapture('Done.\n  - Decided: ship it  '))
   .toEqual({kind:'decision',content:'- Decided: ship it'});
  expect(replyCapture('* Next step: add tests'))
   .toEqual({kind:'task',content:'* Next step: add tests'});
  expect(replyCapture('Decision: maybe ship it\nTask: should we ship?')).toBeUndefined();
 });
});

describe('hook after a completed turn with a code block',()=>{
 const ctx={owner:true,prompt:'Show a sample file',sessionId:'session-1'};
 async function run(answer:string){
  const invoke=vi.fn<ContinuityInvoker>(async()=>{throw new Error('Connection lost');});
  const hooks=new PrimeAutonomyHooks(new EcfTools(new ContinuityClient(invoke)));
  const turn:TurnResult={
   mode:'read-only',sessionId:ctx.sessionId,status:'completed',answer,
   pending:0,answerVerification:'unverified_model_text',evidence:[],
  };
  return {invoke,activity:await hooks.after(ctx,turn,[])};
 }
 it('makes no continuity call for sample content',async()=>{
  for(const block of [sample,policy]){
   const {invoke,activity}=await run(text('Example:',block));
   expect(activity).toEqual([]);
   expect(invoke).not.toHaveBeenCalled();
  }
 });
 it('sends the real decision that follows a code example',async()=>{
  const {invoke,activity}=await run(text(sample,'Decision: use the broker'));
  expect(activity).toHaveLength(1);
  expect(invoke).toHaveBeenCalledOnce();
  expect(invoke.mock.calls[0][0].params).toMatchObject({
   kind:'decision',detail:expect.stringContaining('Decision: use the broker'),
  });
 });
});
