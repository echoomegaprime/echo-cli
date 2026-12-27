import {describe,expect,it} from 'vitest';
import {
 MEDIA_TYPES,MediaCollectError,MediaCollector,defaultMediaConfig,sniffType,
} from '../src/prime/media-collect.js';

const CAPABILITY='echo.media.image_generate';
const PICTURE_BRANDS=['avif','avis','heic','heix','mif1'];
/** An ftyp box with the given major brand, followed by filler. */
const container=(brand:string)=>{
 const box=Buffer.alloc(20);
 box.writeUInt32BE(20,0);box.write('ftyp',4,'latin1');box.write(brand,8,'latin1');
 return Buffer.concat([box,Buffer.alloc(80,1)]);
};
const png=()=>Buffer.concat([
 Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(80,2),
]);
const riff=(form:string)=>Buffer.concat([
 Buffer.from('RIFF'),Buffer.alloc(4,1),Buffer.from(form),Buffer.alloc(20),
]);
const inline=(bytes:Buffer,mime_type?:string)=>
 ({b64_json:bytes.toString('base64'),...(mime_type?{mime_type}:{})});
const collect=(answer:unknown)=>
 new MediaCollector({config:defaultMediaConfig()}).collect(CAPABILITY,answer);

describe('AVIF and HEIC pictures in an MP4-style container',()=>{
 it.each(PICTURE_BRANDS)('does not sniff the major brand %s as a stored type',brand=>{
  expect(sniffType(container(brand))).toBeUndefined();
  expect(sniffType(container(brand).subarray(0,12))).toBeUndefined();
 });

 it.each(PICTURE_BRANDS.flatMap(brand=>
  [undefined,'image/avif','image/heic'].map(type=>({brand,type})),
 ))('refuses an answer whose only media is $brand declared as $type',async({brand,type})=>{
  const refused=collect({data:[inline(container(brand),type)]});
  await expect(refused).rejects.toBeInstanceOf(MediaCollectError);
  await expect(refused).rejects.toThrow(/not an image, video or audio type Prime stores/);
 });

 it.each(PICTURE_BRANDS)('returns the PNG that comes after a %s picture',async brand=>{
  const got=await collect({data:[inline(container(brand)),inline(png(),'image/png')]});
  expect(got).toMatchObject({type:'image/png',source:'base64',from:'b64_json'});
  expect(got!.data.equals(png())).toBe(true);
 });

 it.each([
  ['isom','video/mp4'],['iso5','video/mp4'],['mp42','video/mp4'],['avc1','video/mp4'],
  ['qt  ','video/quicktime'],
 ])('still collects the major brand "%s" as %s',async(brand,type)=>{
  expect(sniffType(container(brand))).toBe(type);
  await expect(collect(inline(container(brand)))).resolves.toMatchObject({type});
 });

 it('keeps the stored types and the results for the other formats',()=>{
  expect(MEDIA_TYPES).toEqual([
   'image/png','image/jpeg','image/webp','image/gif','video/mp4','video/webm',
   'video/quicktime','audio/mpeg','audio/wav',
  ]);
  expect(sniffType(png())).toBe('image/png');
  expect(sniffType(Buffer.from([0xff,0xd8,0xff,0xe0]))).toBe('image/jpeg');
  expect(sniffType(riff('WEBP'))).toBe('image/webp');
  expect(sniffType(riff('WAVE'))).toBe('audio/wav');
  expect(sniffType(Buffer.from('GIF89a'))).toBe('image/gif');
  expect(sniffType(Buffer.from([0x1a,0x45,0xdf,0xa3]))).toBe('video/webm');
  expect(sniffType(Buffer.from('ID3'))).toBe('audio/mpeg');
  expect(sniffType(Buffer.from([0xff,0xfb,0x90,0x00]))).toBe('audio/mpeg');
 });
});
