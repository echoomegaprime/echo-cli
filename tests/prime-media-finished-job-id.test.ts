import {afterEach,describe,expect,it} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PrimeHub,type Capability,type SdkBroker} from '../src/prime/hub.js';
import {defaultMediaConfig} from '../src/prime/media-collect.js';
import {UploadStore,parseUploadsConfig} from '../src/prime/uploads.js';

const SPEECH='echo.cartesia.tts',IMAGE='echo.media.image_generate',CONVERT='echo.acme.convert';
const STATUS='echo.media.job_status';
const PNG_START=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
const picture=Buffer.concat([PNG_START,Buffer.alloc(100,7)]);
const audio=Buffer.concat([Buffer.from('ID3'),Buffer.from([4,0,0,0,0,0,0]),Buffer.alloc(256,7)]);
const inlineAudio={audio_base64:audio.toString('base64'),content_type:'audio/mpeg'};
const inlinePicture={b64_json:picture.toString('base64'),content_type:'image/png'};
const cap=(id:string,category:string,description:string):Capability=>
 ({id,registered:true,health:'green',category,description});

const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});

/** Runs one reviewed request; the SDK stand-in gives `answers` in order and notes what was called. */
async function run(name:string,args:Record<string,unknown>,answers:unknown[]){
 const root=mkdtempSync(join(tmpdir(),'prime-finished-job-'));dirs.push(root);
 const called:string[]=[];
 const sdk={
  search:async()=>[],
  read:async(id:string)=>
   ({registration_state:'registered',health_status:'green',capability:{id}}),
  invoke:async(request:{capability:string})=>{
   called.push(request.capability);return answers.shift();
  },
 } as unknown as SdkBroker;
 let now=Date.parse('2026-11-06T12:00:00Z');
 const hub=new PrimeHub({
  capabilities:[
   cap(SPEECH,'voice','Cartesia TTS'),
   cap(IMAGE,'image','Routed on-prem text-to-image ($0).'),
   cap(CONVERT,'tools','converts notes'),
  ],
  sdk,uploads:new UploadStore(parseUploadsConfig({root})),uploadsOwner:'owner-1',
  mediaConfig:defaultMediaConfig(),
  mediaClock:{now:()=>now,sleep:async ms=>{now+=ms;}},
 });
 const ticket=await hub.prepare({target:'sdk',name,arguments:args});
 return {result:await hub.execute(ticket.id,ticket.digest),called};
}

describe('an answer that carries a job id and the finished file',()=>{
 it.each([
  ['no status',{}],
  ['the status complete',{status:'complete'}],
 ])('is stored with %s from a tool without a status reader',async(_name,status)=>{
  const answer={ok:true,job_id:'job-1',...status,...inlineAudio};
  const {result,called}=await run(SPEECH,{text:'hello'},[answer]);
  expect(result).toMatchObject({
   state:'returned',media:{type:'audio/mpeg',bytes:audio.length},job:{followable:true},
  });
  expect(called).toEqual([SPEECH]);
 });

 it.each([
  ['no status',{}],
  ['the status complete',{status:'complete'}],
 ])('is stored with %s from the on-prem router, without polling',async(_name,status)=>{
  const answer={ok:true,job_id:'job-2',...status,...inlinePicture};
  const {result,called}=await run(IMAGE,{prompt:'a red fox'},[answer]);
  expect(result).toMatchObject({
   state:'returned',media:{type:'image/png',bytes:picture.length},job:{polls:0},
  });
  expect(called).toEqual([IMAGE]);
 });
});

describe('an answer that leaves its job unfinished',()=>{
 it.each([
  ['a pending status',{status:'queued'}],
  ['a pending status beside a preview',{status:'queued',...inlineAudio}],
  ['no status and no media',{}],
 ])('stays submitted with %s and no status reader',async(_name,rest)=>{
  const {result,called}=await run(SPEECH,{text:'hello'},[{ok:true,job_id:'job-3',...rest}]);
  expect(result).toMatchObject({
   state:'submitted',job:{followable:false,providerJobId:'job-3'},
  });
  expect(result).not.toHaveProperty('media');
  expect(called).toEqual([SPEECH]);
 });

 it('stays submitted when a non-media tool answers with a job id and a link',async()=>{
  const answer={ok:true,job_id:'job-4',url:'https://api.example.com/jobs/job-4'};
  const {result}=await run(CONVERT,{text:'notes'},[answer]);
  expect(result).toMatchObject({state:'submitted',job:{providerJobId:'job-4'}});
 });

 it('is still polled on the on-prem router until the file is there',async()=>{
  const {result,called}=await run(IMAGE,{prompt:'a red fox'},[
   {ok:true,job_id:'job-5',status:'queued'},
   {ok:true,job_id:'job-5',status:'running'},
   {ok:true,job_id:'job-5',status:'done',...inlinePicture},
  ]);
  expect(result).toMatchObject({
   state:'returned',media:{type:'image/png',bytes:picture.length},
   job:{polls:2,providerJobId:'job-5'},
  });
  expect(called).toEqual([IMAGE,STATUS,STATUS]);
 });
});
