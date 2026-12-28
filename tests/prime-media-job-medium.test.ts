import {afterEach,describe,expect,it} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {Json} from '../src/prime/hub.js';
import {MediaCollector,defaultMediaConfig,type InvokeKind} from '../src/prime/media-collect.js';
import {MediaJobs,type JobMedia} from '../src/prime/media-jobs.js';
import {UploadStore,parseUploadsConfig} from '../src/prime/uploads.js';

const requestId='abcdef12-3456-7890-abcd-ef1234567890';
const VIDEO='echo.media.video_generate';
const HOST='https://api.together.ai/';
const PICTURE_LINK=HOST+'cover',VIDEO_LINK=HOST+'clip',AUDIO_LINK=HOST+'track';
const GONE_LINK=HOST+'gone';

const png=Buffer.concat([
 Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(80,2),
]);
const mp4=Buffer.concat([
 Buffer.from([0,0,0,20]),Buffer.from('ftypisom'),Buffer.alloc(8),Buffer.alloc(80,1),
]);
const mp3=Buffer.concat([Buffer.from('ID3'),Buffer.alloc(80,7)]);
const b64=(data:Buffer)=>data.toString('base64');
const files:Record<string,{type:string;data:Buffer}>={
 [PICTURE_LINK]:{type:'image/png',data:png},
 [VIDEO_LINK]:{type:'video/mp4',data:mp4},
 [AUDIO_LINK]:{type:'audio/mpeg',data:mp3},
};

const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});

function collectorWithLinks(){
 const read:string[]=[],config=defaultMediaConfig();
 const fetchImpl=(async(url:URL|string)=>{
  read.push(String(url));
  const file=files[String(url)];
  if(!file)return new Response('gone',{status:404});
  return new Response(new Uint8Array(file.data),{headers:{'content-type':file.type}});
 }) as unknown as typeof fetch;
 return {read,config,collector:new MediaCollector({config,fetch:fetchImpl})};
}

/** Runs one job of `kind` whose provider gives `answer`, with a real collector and uploads store. */
async function run(kind:InvokeKind,answer:Json){
 const root=mkdtempSync(join(tmpdir(),'prime-job-medium-'));dirs.push(root);
 const uploads=new UploadStore(parseUploadsConfig({root}));
 const {read,config,collector}=collectorWithLinks();
 const jobs=new MediaJobs({
  invoke:async()=>({ok:true as const,body:answer}),
  describe:()=>({kind,provider:'fixture',label:'Fixture'}),
  config,collector,uploads,owner:'owner',
 });
 const view=await jobs.execute(requestId,VIDEO,{prompt:'a red fox'});
 return {view,media:view.media as JobMedia,uploads,read};
}

/** The one stored upload is the returned media, and the Library artifact points at it. */
async function expectStored(
 seen:Awaited<ReturnType<typeof run>>,type:string,artifactKind:string,
){
 expect(seen.view.state).toBe('returned');
 expect(seen.view).not.toHaveProperty('mediaError');
 expect(seen.media.type).toBe(type);
 const stored=await seen.uploads.list('owner');
 expect(stored.map(meta=>({id:meta.id,type:meta.type}))).toEqual([
  {id:seen.media.uploadId,type},
 ]);
 const artifact=await seen.uploads.getArtifact('owner',seen.media.artifactId!);
 expect(artifact).toMatchObject({kind:artifactKind,upload_id:seen.media.uploadId});
}

const fourPictures=()=>Array.from({length:4},()=>({b64_json:b64(png)}));

describe('a job whose answer holds its result and another medium',()=>{
 it.each<[string,Json]>([
  ['an inline picture and a video link',{image_b64:b64(png),video_url:VIDEO_LINK}],
  ['both inline',{image_b64:b64(png),video_b64:b64(mp4)}],
  ['a picture link before the video link',{data:[{url:PICTURE_LINK},{url:VIDEO_LINK}]}],
  ['a picture link after the video link',{data:[{url:VIDEO_LINK},{url:PICTURE_LINK}]}],
  ['an inline video and a picture link',{image_url:PICTURE_LINK,video_b64:b64(mp4)}],
  ['a picture under the video key',{video_url:PICTURE_LINK,url:VIDEO_LINK}],
  ['eight inline pictures before the video link',
   {previews:fourPictures(),frames:fourPictures(),url:VIDEO_LINK}],
 ])('stores the video: %s',async(_name,answer)=>{
  await expectStored(await run('video',answer),'video/mp4','video');
 });

 it.each<[InvokeKind,string]>([['music','music'],['sfx','sound'],['voice','voice']])(
  'stores the audio of a %s job beside cover art',async(kind,artifactKind)=>{
   const linked=await run(kind,{image_b64:b64(png),audio_url:AUDIO_LINK});
   await expectStored(linked,'audio/mpeg',artifactKind);
   const inline=await run(kind,{data:[{b64:b64(png)},{b64:b64(mp3)}]});
   await expectStored(inline,'audio/mpeg',artifactKind);
  });

 it.each<InvokeKind>(['image','image-edit'])('stores the picture of an %s job',async kind=>{
  const linked=await run(kind,{video_b64:b64(mp4),image_url:PICTURE_LINK});
  await expectStored(linked,'image/png','image');
  const inline=await run(kind,{data:[{b64:b64(mp4)},{b64:b64(png)}]});
  await expectStored(inline,'image/png','image');
 });
});

describe('an answer without a readable file of the medium of the job',()=>{
 it('still returns the only picture of a video job, and reads its link once',async()=>{
  const seen=await run('video',{image_url:PICTURE_LINK});
  await expectStored(seen,'image/png','video');
  expect(seen.read).toEqual([PICTURE_LINK]);
 });

 it('still returns the picture when the video link cannot be read',async()=>{
  const seen=await run('video',{image_b64:b64(png),video_url:GONE_LINK});
  await expectStored(seen,'image/png','video');
  expect(seen.read).toEqual([GONE_LINK]);
 });

 it('still says why when nothing can be read',async()=>{
  const {view,uploads}=await run('video',{video_url:GONE_LINK});
  expect(view).toMatchObject({state:'returned',mediaErrorKind:'unreadable'});
  expect(view.mediaError).toContain('HTTP 404');
  expect(await uploads.list('owner')).toEqual([]);
 });
});

it('takes the first readable source when the caller names no medium',async()=>{
 const {collector,read}=collectorWithLinks();
 const got=await collector.collect(VIDEO,{image_b64:b64(png),video_url:VIDEO_LINK});
 expect(got).toMatchObject({type:'image/png',from:'image_b64'});
 expect(read).toEqual([]);
});
