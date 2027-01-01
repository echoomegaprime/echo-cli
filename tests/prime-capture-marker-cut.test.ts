import {describe,it,expect} from 'vitest';
import {ContinuityClient,type PrimeCapturePayload} from '../src/code/continuity.js';
import {EcfTools} from '../src/code/tools/ecf.js';
import {redact} from '../src/code/workspace.js';
import {PrimeAutonomyHooks} from '../src/prime/autonomy-hooks.js';
import type {TurnResult} from '../src/code/agent.js';
import type {Message} from '../src/code/sessions.js';

const marker='[REDACTED]',label='password:',hidden=label+' '+marker;
const header='session_summary: Recent assistant assertions, not independently verified.\n';
const assertion='Assistant assertion (not independently verified): ';
const ctx={owner:true,prompt:'Inspect the code',sessionId:'session-1'};
const turn:TurnResult={
 mode:'read-only',sessionId:ctx.sessionId,status:'completed',answer:'Inspected the code.',
 pending:0,answerVerification:'unverified_model_text',evidence:[],
};

function recorder(){
 const sent:PrimeCapturePayload[]=[];
 const tools=new EcfTools(new ContinuityClient(async request=>{
  sent.push(request.params as PrimeCapturePayload);
  throw new Error('Connection lost');
 }));
 return {sent,tools};
}
/** Everything that one finished turn sends to continuity, with one summary of all the answers. */
async function sentAfter(answers:string[],answer=turn.answer){
 const {sent,tools}=recorder();
 const hooks=new PrimeAutonomyHooks(tools,undefined,undefined,answers.length||1);
 const messages:Message[]=answers.map(content=>({
  role:'assistant',content:JSON.stringify({action:'final',content}),
 }));
 const activity=await hooks.after(ctx,{...turn,answer},messages);
 for(const {detail} of sent){
  expect(detail.length).toBeLessThanOrEqual(4000);
  expect(redact(detail)).toBe(detail);
 }
 return {activity,sent:sent.map(({kind,detail})=>({kind,detail}))};
}
/** Plain text up to the passage, of which exactly the first kept characters lie before the limit. */
const before=(limit:number,kept:number,start='')=>start.padEnd(limit-kept-1,'x')+' ';

describe('a cut at a redaction marker',()=>{
 it.each([11,12,15,18,19])('keeps the summary when %i units of an answer passage fit',async kept=>{
  const plain=before(500,kept);
  const {sent}=await sentAfter(['First answer',plain+hidden+' tail','Next answer']);
  const detail=header+'First answer\n'+plain+hidden+'\nNext answer';
  expect(sent).toEqual([{kind:'note',detail}]);
 });
 it.each([9,10])('keeps the summary when only %i units before the marker fit',async kept=>{
  const answer=before(500,kept)+hidden+' tail';
  const {sent}=await sentAfter(['First answer',answer,'Next answer','Last answer']);
  const detail=header+'First answer\n'+answer.slice(0,500)+'\n'+marker+' answer\nLast answer';
  expect(sent).toEqual([{kind:'note',detail}]);
 });
 it.each([11,15,19])('keeps a full summary when %i units of the passage fit',async kept=>{
  const full=Array.from({length:7},()=>'x'.repeat(500)),start=header+full.join('\n')+'\n';
  const plain=before(3900-start.length,kept);
  const {sent}=await sentAfter([...full,plain+hidden+' tail']);
  expect(sent).toEqual([{kind:'note',detail:start+plain+hidden}]);
 });
 it.each([
  ['decision','Decision: ',11],['decision','Decision: ',19],['task','Task: ',11],['task','Task: ',19],
 ] as const)('keeps a %s line that starts with "%s" when %i units fit',async(kind,prefix,kept)=>{
  const plain=before(1500,kept,prefix);
  const {sent}=await sentAfter([],plain+hidden+' tail');
  expect(sent).toEqual([{kind,detail:assertion+plain+hidden}]);
 });
});

describe('text that was never redacted',()=>{
 it('is still refused in a direct capture',async()=>{
  const {sent,tools}=recorder();
  const result=await tools.capture({kind:'note',content:label+' sample'},ctx);
  expect(result.state).toBe('unavailable');
  expect(sent).toEqual([]);
 });
 it('is still refused in a decision line',async()=>{
  const {activity,sent}=await sentAfter([],'Decision: use '+label+' sample');
  expect(activity).toEqual([expect.objectContaining({state:'unavailable'})]);
  expect(sent).toEqual([]);
 });
 it('is still refused in a summary when the cut falls inside a quoted value',async()=>{
  const answer=before(500,20)+label+' "several sample words"';
  const {activity,sent}=await sentAfter([answer,'Next answer']);
  expect(activity).toEqual([expect.objectContaining({state:'unavailable'})]);
  expect(sent).toEqual([]);
 });
});
