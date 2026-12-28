import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import {afterEach, describe, expect, it} from 'vitest';
import {UploadStore, parseUploadsConfig} from '../src/prime/uploads.js';

const roots:string[]=[];

afterEach(async()=>{
 for(const root of roots.splice(0))await rm(root,{recursive:true,force:true});
});

async function download(store:UploadStore,title:string,type='text/plain',download=true){
 const artifact=await store.registerArtifact('owner-1',{title,kind:'document',type,content:'sample',provenance:{source:'library'}});
 const body=new PassThrough();
 const chunks:Buffer[]=[];
 body.on('data',(chunk:Buffer)=>chunks.push(chunk));
 const headers=new Map<string,string>();
 const response=body as PassThrough&{setHeader(name:string,value:string):void;writeHead(status:number):void};
 response.setHeader=(name,value)=>{headers.set(name.toLowerCase(),value);};
 response.writeHead=()=>{};
 await store.serveArtifactFile({} as never,response,'owner-1',artifact.id,download);
 return {headers,body:Buffer.concat(chunks).toString('utf8')};
}

describe('artifact download filenames',()=>{
 it('adds the type extension unless the final suffix is a real file extension',async()=>{
  const root=await mkdtemp(join(tmpdir(),'echo-artifact-store-'));
  roots.push(root);
  const store=new UploadStore(parseUploadsConfig({root}));
  const cases=[
   ['Release 2.0 notes','text/markdown','Release 2.0 notes.md'],
   ['knowledge.search followed by a prompt that is deliberately longer than eighty characters for this check','application/json','knowledge.search followed by a prompt that is deliberately longer than eighty ch.json'],
   ['A sentence ending in a period.','text/plain','A sentence ending in a period..txt'],
   ['Version 1.5','application/json','Version 1.5.json'],
   ['Plain report','text/plain','Plain report.txt'],
   ['notes.md','text/plain','notes.md'],
   ['data.csv','application/json','data.csv'],
   ['main.py','text/markdown','main.py'],
  ] as const;
 for(const [title,type,expected] of cases){
   const result=await download(store,title,type);
   expect(result.headers.get('content-disposition')).toContain(`attachment; filename="${expected}"`);
   expect(result.headers.get('content-type')).toBe(type);
   expect(result.body).toBe('sample');
  }
 });

 it('preserves inline disposition while fixing the filename',async()=>{
  const root=await mkdtemp(join(tmpdir(),'echo-artifact-store-'));
  roots.push(root);
  const store=new UploadStore(parseUploadsConfig({root}));
  const result=await download(store,'knowledge.search prompt','application/json',false);
  expect(result.headers.get('content-disposition')).toContain('inline; filename="knowledge.search prompt.json"');
 });
});
