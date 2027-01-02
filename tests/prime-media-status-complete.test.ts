import {afterEach,describe,expect,it} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PrimeHub,type Capability,type SdkBroker} from '../src/prime/hub.js';
import {defaultMediaConfig} from '../src/prime/media-collect.js';
import {UploadStore,parseUploadsConfig} from '../src/prime/uploads.js';

const IMAGE='echo.media.image_generate',CONVERT='echo.acme.convert';
const STATUS='echo.media.job_status';
const PNG_START=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
const picture=Buffer.concat([PNG_START,Buffer.alloc(100,7)]);
const inlinePicture={b64_json:picture.toString('base64'),content_type:'image/png'};
const cap=(id:string,category:string,description:string):Capability=>
 ({id,registered:true,health:'green',category,description});

const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});

/** Runs one reviewed request; the SDK stand-in gives `answers` in order and notes what was called. */
async function run(name:string,args:Record<string,unknown>,answers:unknown[]){
 const root=mkdtempSync(join(tmpdir(),'prime-status-complete-'));dirs.push(root);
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

describe.each(['complete','COMPLETE','completed'])('a job with the status %s',status=>{
 it('is returned with its result from a tool that does not make media',async()=>{
  const answer={ok:true,job_id:'job-1',status,result:'the converted notes'};
  const {result,called}=await run(CONVERT,{text:'notes'},[answer]);
  expect(result).toMatchObject({state:'returned',result:{result:'the converted notes'}});
  expect(called).toEqual([CONVERT]);
 });

 it('ends the polling of the on-prem router and has its picture stored',async()=>{
  const {result,called}=await run(IMAGE,{prompt:'a red fox'},[
   {ok:true,job_id:'job-2',status:'queued'},
   {ok:true,job_id:'job-2',status,...inlinePicture},
  ]);
  expect(result).toMatchObject({
   state:'returned',media:{type:'image/png',bytes:picture.length},
   job:{polls:1,providerJobId:'job-2'},
  });
  expect(called).toEqual([IMAGE,STATUS]);
 });
});

describe('a job with another status',()=>{
 it('stays submitted when a tool that does not make media says queued',async()=>{
  const answer={ok:true,job_id:'job-3',status:'queued'};
  const {result,called}=await run(CONVERT,{text:'notes'},[answer]);
  expect(result).toMatchObject({state:'submitted',job:{providerJobId:'job-3'}});
  expect(called).toEqual([CONVERT]);
 });

 it('ends as blocked without media when a status read says failed',async()=>{
  const {result,called}=await run(IMAGE,{prompt:'a red fox'},[
   {ok:true,job_id:'job-4',status:'queued'},
   {ok:false,job_id:'job-4',status:'failed',error:'out of memory'},
  ]);
  expect(result).toMatchObject({state:'blocked',job:{polls:1,providerJobId:'job-4'}});
  expect(result).not.toHaveProperty('media');
  expect(called).toEqual([IMAGE,STATUS]);
 });
});
