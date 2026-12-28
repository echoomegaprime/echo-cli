import {describe,expect,it} from 'vitest';
import {
 MediaCollectError,MediaCollector,defaultMediaConfig,findMedia,
} from '../src/prime/media-collect.js';

const CAPABILITY='echo.media.image_generate';
const B64_FIELDS=[
 'b64_json','b64','image_b64','audio_base64','audio_b64','video_b64','video_base64','base64',
 'content_base64','bytesBase64Encoded',
];
const PNG_START=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
const picture=(filler=100)=>Buffer.concat([PNG_START,Buffer.alloc(filler,7)]);
const sound=()=>Buffer.concat([Buffer.from('ID3'),Buffer.alloc(100,5)]);
const dataUrl=(type:string,data:Buffer)=>'data:'+type+';base64,'+data.toString('base64');
const collect=(answer:unknown,maxBytes?:number)=>
 new MediaCollector({config:defaultMediaConfig(),maxBytes}).collect(CAPABILITY,answer);

describe('a complete data URL inside a base64 field of a provider answer',()=>{
 it.each(B64_FIELDS)('reads the exact bytes and type from %s, also in a nested list',async key=>{
  for(const [type,data] of [
   ['image/png',picture()],['image/png',picture(6000)],['audio/mpeg',sound()],
  ] as const){
   const entry={[key]:dataUrl(type,data)};
   for(const answer of [entry,{ok:true,result:{data:[entry]}}]){
    const got=await collect(answer);
    expect(got).toMatchObject({type,source:'base64',from:key});
    expect(got?.data.equals(data)).toBe(true);
   }
  }
 });

 it('takes the type in the data URL before the type field beside it',()=>{
  const data=picture();
  expect(findMedia({b64_json:dataUrl('image/png',data),mime_type:'audio/mpeg'})).toEqual([
   {kind:'base64',data:data.toString('base64'),type:'image/png',key:'b64_json'},
  ]);
 });

 it('refuses a data URL whose type contradicts its bytes',async()=>{
  const refused=collect({audio_base64:dataUrl('audio/mpeg',picture())});
  await expect(refused).rejects.toBeInstanceOf(MediaCollectError);
  await expect(refused).rejects.toThrow(/says audio\/mpeg but its bytes are image\/png/);
 });

 it('refuses a data URL over the media limit',async()=>{
  const refused=collect({b64_json:dataUrl('image/png',picture(6000))},1024);
  await expect(refused).rejects.toBeInstanceOf(MediaCollectError);
  await expect(refused).rejects.toThrow(/larger than the media limit/);
 });

 it.each(B64_FIELDS)('still reads bare base64 in %s',async key=>{
  const got=await collect({[key]:picture().toString('base64')});
  expect(got).toMatchObject({type:'image/png',source:'base64',from:key});
  expect(got?.data.equals(picture())).toBe(true);
 });

 it.each([
  'this text is not base64!','data:image/png,not-a-base64-url','data:image/png;base64,',
  'data:image/png;base64,***not base64***',
 ])('still refuses the text "%s"',async text=>{
  const refused=collect({b64_json:text});
  await expect(refused).rejects.toBeInstanceOf(MediaCollectError);
  await expect(refused).rejects.toThrow(/inline data is not base64/);
 });

 it('still does not read a data URL in the field image',()=>{
  expect(findMedia({image:dataUrl('image/png',picture())})).toEqual([]);
 });
});
