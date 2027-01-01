import {describe,expect,it} from 'vitest';
import {MEDIA_TYPES,MediaCollectError,MediaCollector,defaultMediaConfig,sniffType} from '../src/prime/media-collect.js';

const CAPABILITY='echo.media.audio_generate';
const container=(brand:string)=>{
 const box=Buffer.alloc(20);
 box.writeUInt32BE(20,0);box.write('ftyp',4,'latin1');box.write(brand,8,'latin1');
 return Buffer.concat([box,Buffer.alloc(80,1)]);
};
const adts=(second:number)=>Buffer.from([0xff,second,0x90,0x00]);
const mp3=(header:number[])=>Buffer.from(header);
const inline=(bytes:Buffer,mime_type?:string)=>({audio_base64:bytes.toString('base64'),...(mime_type?{mime_type}:{})});
const collect=(answer:unknown)=>new MediaCollector({config:defaultMediaConfig()}).collect(CAPABILITY,answer);

describe('generated audio containers',()=>{
 it.each(['M4A ','M4B '])('does not sniff %j as a stored type',brand=>{
  expect(sniffType(container(brand))).toBeUndefined();
 });

 it.each([0xf1,0xf9,0xf0,0xf8])('does not sniff ADTS header ff %j as MP3',second=>{
  expect(sniffType(adts(second))).toBeUndefined();
 });

 it.each(['audio/mp4','audio/aac',undefined])('refuses unsupported inline audio declared as %j',async mime_type=>{
  const refused=collect(inline(container('M4A '),mime_type));
  await expect(refused).rejects.toBeInstanceOf(MediaCollectError);
 });

 it('returns a readable file after unsupported audio',async()=>{
  const readable=Buffer.concat([mp3([0xff,0xfb,0x90,0x00]),Buffer.alloc(12,2)]);
  const got=await collect({data:[inline(container('M4A '),'audio/mp4'),inline(readable,'audio/mpeg')]});
  expect(got).toMatchObject({type:'audio/mpeg',source:'base64',from:'audio_base64'});
  expect(got?.data.equals(readable)).toBe(true);
 });

 it('keeps the stored type list and supported MP3 headers',()=>{
  expect(MEDIA_TYPES).toEqual([
   'image/png','image/jpeg','image/webp','image/gif','video/mp4','video/webm',
   'video/quicktime','audio/mpeg','audio/wav',
  ]);
  for(const header of [[0xff,0xfb],[0xff,0xfa],[0xff,0xf3],[0xff,0xf2]])expect(sniffType(mp3([...header,0x90,0x00]))).toBe('audio/mpeg');
  expect(sniffType(Buffer.from('ID3'))).toBe('audio/mpeg');
 });

 it.each([
  ['isom','video/mp4'],['iso5','video/mp4'],['mp42','video/mp4'],['avc1','video/mp4'],['M4V ','video/mp4'],['qt  ','video/quicktime'],
 ])('keeps supported ftyp brand %j as %s',async(brand,type)=>{
  expect(sniffType(container(brand))).toBe(type);
  await expect(collect(inline(container(brand)))).resolves.toMatchObject({type});
 });
});
