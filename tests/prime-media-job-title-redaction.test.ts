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
const png=Buffer.concat([
 Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(80,2),
]);

const KEY_MARKER='[REDACTED PRIVATE KEY]';
const [begin,end]=['BEGIN','END'].map(word=>`-----${word} RSA PRIVATE KEY-----`);
/** Longer than the title limit. */
const KEY=[begin,...Array.from({length:10},()=>'Zz9'.repeat(20)),end].join('\n');
const WORDS=['violet','harbor','lantern','meadow','violet','harbor','lantern','meadow'].join(' ');

const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});

/** Runs one picture job with a real uploads store and gives the title of its Library artifact. */
async function titleOf(prompt:string){
 const root=mkdtempSync(join(tmpdir(),'prime-job-title-'));dirs.push(root);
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
 expect((await uploads.listArtifacts('owner')).map(item=>item.title)).toEqual([artifact.title]);
 return artifact.title;
}

describe('the Library title of a stored Studio result',()=>{
 it.each([
  {place:'near the start',before:'Before'},
  {place:'near the limit',before:'a'.repeat(140)},
 ])('hides a long key block $place and keeps the text after it',async({before})=>{
  expect(await titleOf(`${before}\n${KEY}\nAfter the key`))
   .toBe(`${LABEL}${before}\n${KEY_MARKER}\nAfter the key`);
 });

 it('cuts the text after a key block to the limit',async()=>{
  const after='c'.repeat(300);
  expect(await titleOf(`${KEY}\n${after}`))
   .toBe(`${LABEL}${KEY_MARKER}\n${after}`.slice(0,LIMIT));
 });

 it('hides every word of a quoted password that crosses the limit',async()=>{
  const quoted=(value:string)=>`${'a'.repeat(140)} password: "${value}" on a sign`;
  expect(await titleOf(quoted(WORDS))).toBe(LABEL+quoted('[REDACTED]'));
 });

 it('stays within the limit when the cut falls inside a marker',async()=>{
  const lead=' password: "';
  const before='a'.repeat(LIMIT-5-LABEL.length-lead.length)+lead;
  expect(await titleOf(`${before}${WORDS}" on a sign`)).toBe(LABEL+before);
 });

 it('keeps a short ordinary prompt in full',async()=>{
  expect(await titleOf('a red fox')).toBe('Fixture: a red fox');
 });

 it('cuts a long ordinary prompt to exactly the limit',async()=>{
  const prompt='b'.repeat(300);
  expect(await titleOf(prompt)).toBe((LABEL+prompt).slice(0,LIMIT));
 });
});
