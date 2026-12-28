import {describe,it,expect} from 'vitest';
import {ContinuityClient,type PrimeCapturePayload} from '../src/code/continuity.js';
import {EcfTools} from '../src/code/tools/ecf.js';
import {PrimeAutonomyHooks,replyCapture} from '../src/prime/autonomy-hooks.js';
import type {TurnResult} from '../src/code/agent.js';
import type {Message} from '../src/code/sessions.js';

const emoji='\u{1F600}',unpaired=/\p{Surrogate}/u;
const header='session_summary: Recent assistant assertions, not independently verified.\n';
const ctx={owner:true,prompt:'Inspect the code',sessionId:'session-1'};
const turn:TurnResult={
 mode:'read-only',sessionId:ctx.sessionId,status:'completed',answer:'Inspected the code.',
 pending:0,answerVerification:'unverified_model_text',evidence:[],
};

/** The text that one summary of all the answers sends to continuity. */
async function summaryOf(answers:string[]):Promise<string>{
 const details:string[]=[];
 const client=new ContinuityClient(async request=>{
  details.push((request.params as PrimeCapturePayload).detail);
  throw new Error('Connection lost');
 });
 const hooks=new PrimeAutonomyHooks(new EcfTools(client),undefined,undefined,answers.length);
 const messages:Message[]=answers.map(content=>({
  role:'assistant',content:JSON.stringify({action:'final',content}),
 }));
 await hooks.after(ctx,turn,messages);
 expect(details).toHaveLength(1);
 return details[0];
}

describe.each([['decision','Decision: '],['task','Task: ']])('%s line limit',(kind,prefix)=>{
 const upTo=(length:number)=>prefix+'x'.repeat(length-prefix.length);
 it('leaves out an emoji that crosses the limit',()=>{
  expect(replyCapture(upTo(1499)+emoji+' tail')).toEqual({kind,content:upTo(1499)});
 });
 it('keeps an emoji that ends exactly at the limit',()=>{
  const whole=upTo(1498)+emoji;
  expect(replyCapture(whole)).toEqual({kind,content:whole});
  expect(replyCapture(whole+' tail')).toEqual({kind,content:whole});
  expect(replyCapture(whole+emoji)).toEqual({kind,content:whole});
 });
 it('cuts plain text at the limit and leaves shorter text unchanged',()=>{
  expect(replyCapture(upTo(1600))).toEqual({kind,content:upTo(1500)});
  expect(replyCapture(prefix+'ship it '+emoji)).toEqual({kind,content:prefix+'ship it '+emoji});
 });
});

describe('session summary limits',()=>{
 const x=(length:number)=>'x'.repeat(length);
 it('leaves out an emoji that crosses the limit of an answer',async()=>{
  const first=await summaryOf([x(499)+emoji+' tail','Next answer']);
  expect(first).toBe(header+x(499)+'\nNext answer');
  expect(await summaryOf([x(499)+emoji])).toBe(header+x(499));
 });
 it('keeps an emoji that ends exactly at the limit of an answer',async()=>{
  const detail=await summaryOf([x(498)+emoji+' tail','Next answer']);
  expect(detail).toBe(header+x(498)+emoji+'\nNext answer');
 });
 it('cuts plain answers at the limit and leaves shorter ones unchanged',async()=>{
  const detail=await summaryOf([x(600),'Done '+emoji]);
  expect(detail).toBe(header+x(500)+'\nDone '+emoji);
 });

 const full=Array.from({length:7},()=>x(500)),start=header+full.join('\n')+'\n';
 it('leaves out an emoji that crosses the limit of the whole summary',async()=>{
  const last=x(3899-start.length),detail=await summaryOf([...full,last+emoji+' tail']);
  expect(detail).toBe(start+last);
  expect(detail).not.toMatch(unpaired);
 });
 it('keeps an emoji that ends exactly at the limit of the whole summary',async()=>{
  const last=x(3898-start.length)+emoji;
  expect(await summaryOf([...full,last+' tail'])).toBe(start+last);
 });
 it('cuts a plain summary at the limit',async()=>{
  expect(await summaryOf([...full,x(500)])).toBe(start+x(3900-start.length));
 });
});
