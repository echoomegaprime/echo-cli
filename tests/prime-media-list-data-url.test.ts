import {describe,expect,it} from 'vitest';
import {MediaCollector,defaultMediaConfig,findMedia} from '../src/prime/media-collect.js';

const PNG_START=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
const picture=(filler:number)=>Buffer.concat([PNG_START,Buffer.alloc(filler,7)]);
const dataUrl=(data:Buffer)=>'data:image/png;base64,'+data.toString('base64');
const LIST_KEYS=['image_urls','video_urls','audio_urls','urls'];
const LINK='https://media.example.com/a.png';

describe('data URLs inside the link lists of a provider answer',()=>{
 it.each(LIST_KEYS)('finds and reads short and long data URLs in %s',async key=>{
  const short=picture(100),long=picture(6000);
  expect(dataUrl(short).length).toBeLessThan(4096);
  expect(dataUrl(long).length).toBeGreaterThan(4096);
  const collector=new MediaCollector({config:defaultMediaConfig()});
  for(const data of [short,long]){
   const answer={ok:true,result:{[key]:[dataUrl(data)]}};
   expect(findMedia(answer)).toEqual([
    {kind:'base64',data:data.toString('base64'),type:'image/png',key},
   ]);
   const got=await collector.collect('echo.fal.generate',answer);
   expect(got).toMatchObject({type:'image/png',source:'base64',from:key});
   expect(got?.data.equals(data)).toBe(true);
  }
 });

 it('puts the inline data before a link listed ahead of it',()=>{
  const found=findMedia({image_urls:[LINK,dataUrl(picture(100))]});
  expect(found.map(source=>source.kind)).toEqual(['base64','url']);
  expect(found[1]).toMatchObject({url:LINK,key:'image_urls'});
 });

 it.each(LIST_KEYS)('still finds links in %s and ignores one over 4096 characters',key=>{
  const tooLong=LINK+'?q='+'a'.repeat(4096);
  const found=findMedia({[key]:[LINK,'/out/a.png',tooLong]});
  expect(found).toEqual([
   {kind:'url',url:LINK,type:undefined,key},
   {kind:'url',url:'/out/a.png',type:undefined,key},
  ]);
 });

 it('still ignores a data URL that is not base64 and one under the bare field image',()=>{
  expect(findMedia({image_urls:['data:image/png,abc','data:image/svg+xml,%3Csvg%3E']})).toEqual([]);
  expect(findMedia({image:dataUrl(picture(100))})).toEqual([]);
 });
});
