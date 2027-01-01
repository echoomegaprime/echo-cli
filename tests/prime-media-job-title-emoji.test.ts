import {afterEach,describe,expect,it} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {Json} from '../src/prime/hub.js';
import {MediaCollector,defaultMediaConfig} from '../src/prime/media-collect.js';
import {MediaJobs,type JobMedia} from '../src/prime/media-jobs.js';
import {UploadStore,parseUploadsConfig} from '../src/prime/uploads.js';

const requestId='abcdef12-3456-7890-abcd-ef1234567890';
const LIMIT=200,LABEL='Fixture: ';
/** One emoji, two units long. */
const FOX='\u{1F98A}';
const png=Buffer.concat([
 Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(80,2),
]);

const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});

/** Runs one picture job with a real uploads store and gives the title of its Library artifact. */
async function titleOf(prompt:string){
 const root=mkdtempSync(join(tmpdir(),'prime-job-emoji-'));dirs.push(root);
 const uploads=new UploadStore(parseUploadsConfig({root}));
 const config=defaultMediaConfig(),sent:Json[]=[];
 const jobs=new MediaJobs({
  invoke:async(_capability,params)=>{
   sent.push(params);
   return {ok:true as const,body:{image_b64:png.toString('base64')}};
  },
  describe:()=>({kind:'image' as const,provider:'fixture',label:'Fixture'}),
  config,collector:new MediaCollector({config}),uploads,owner:'owner',
 });
 const view=await jobs.execute(requestId,'echo.media.image_generate',{prompt});
 expect(view.state).toBe('returned');
 expect(view).not.toHaveProperty('mediaError');
 expect(sent).toEqual([{prompt}]);
 const media=view.media as JobMedia;
 const artifact=await uploads.getArtifact('owner',media.artifactId!);
 expect(artifact.upload_id).toBe(media.uploadId);
 expect(artifact.title.length).toBeLessThanOrEqual(LIMIT);
 // With the u flag this matches only a half that stands alone.
 expect(artifact.title).not.toMatch(/\p{Surrogate}/u);
 return artifact.title;
}
/** Plain text that makes the title, with its label, exactly `length` units long. */
const fill=(length:number)=>'a'.repeat(length-LABEL.length);

describe('emoji at the end of the Library title of a Studio result',()=>{
 it('leaves out the whole emoji that crosses the limit',async()=>{
  const before=fill(LIMIT-1);
  expect(await titleOf(`${before}${FOX} in the snow`)).toBe(LABEL+before);
 });

 it('keeps an emoji that ends exactly at the limit',async()=>{
  const before=fill(LIMIT-2);
  expect(await titleOf(`${before}${FOX} in the snow`)).toBe(LABEL+before+FOX);
 });

 it('leaves out an emoji that starts after the limit',async()=>{
  const before=fill(LIMIT);
  expect(await titleOf(`${before}${FOX}`)).toBe(LABEL+before);
 });

 it.each(['','a'])('cuts a row of emoji after "%s" between two of them',async lead=>{
  const count=Math.floor((LIMIT-LABEL.length-lead.length)/FOX.length);
  expect(await titleOf(lead+FOX.repeat(150))).toBe(LABEL+lead+FOX.repeat(count));
 });

 it('still cuts a long plain prompt to exactly the limit',async()=>{
  expect(await titleOf('b'.repeat(300))).toBe((LABEL+'b'.repeat(300)).slice(0,LIMIT));
 });

 it('keeps a short prompt with an emoji in full',async()=>{
  expect(await titleOf(`a red fox ${FOX}`)).toBe(`${LABEL}a red fox ${FOX}`);
 });
});
