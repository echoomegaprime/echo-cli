import {describe,expect,it,vi} from 'vitest';
import {MediaCollector,defaultMediaConfig} from '../src/prime/media-collect.js';

const CAPABILITY='echo.voice.speak';
const LAN='http://192.168.1.220:8239';
const HOME='http://127.0.0.1:8239';
const mp3=Buffer.concat([Buffer.from('ID3'),Buffer.alloc(100,1)]);

/** Answers a redirect to each of `locations` in turn, then the audio file, and records every address. */
function setup(...locations:string[]){
 const seen:string[]=[];
 const fetchImpl=vi.fn(async(url:URL|string)=>{
  seen.push(String(url));
  const location=locations.shift();
  if(location)return new Response(null,{status:302,headers:{location}});
  return new Response(new Uint8Array(mp3),{status:200,headers:{'content-type':'audio/mpeg'}});
 });
 const collector=new MediaCollector({
  config:defaultMediaConfig(),fetch:fetchImpl as unknown as typeof fetch,
 });
 return {seen,collect:(url:string)=>collector.collect(CAPABILITY,{url})};
}

describe('a result link on the LAN address of its own service',()=>{
 it.each([
  '/audio/c.mp3',
  '//audio/c.mp3',
  '///audio/c.mp3',
  '/audio/c.mp3?take=2&part=a',
  '//audio/c.mp3?take=2&part=//a',
  '//files.example.com/c.mp3',
  '///files.example.com/c.mp3',
 ])('reads %s from the mapped origin, path and query unchanged',async path=>{
  const {seen,collect}=setup();
  const file=await collect(LAN+path);
  expect(seen).toEqual([HOME+path]);
  expect(file).toMatchObject({type:'audio/mpeg',source:'url'});
  expect(file?.data.equals(mp3)).toBe(true);
 });

 it.each([
  '/audio/c.mp3',
  '//audio/c.mp3',
  '///audio/c.mp3?take=2',
  '//files.example.com/c.mp3',
 ])('follows a redirect to %s on the mapped origin',async path=>{
  const {seen,collect}=setup(LAN+path);
  await expect(collect(LAN+'/start.mp3')).resolves.toMatchObject({type:'audio/mpeg'});
  expect(seen).toEqual([HOME+'/start.mp3',HOME+path]);
 });

 it.each([
  'http://192.168.1.220:8240//audio/c.mp3',
  'http://files.example.com:8239//audio/c.mp3',
  'https://files.example.com//audio/c.mp3',
  '//audio/c.mp3',
  '//files.example.com/c.mp3',
 ])('still refuses %s without a request',async link=>{
  const {seen,collect}=setup();
  await expect(collect(link)).rejects.toBeInstanceOf(Error);
  expect(seen).toEqual([]);
 });
});
