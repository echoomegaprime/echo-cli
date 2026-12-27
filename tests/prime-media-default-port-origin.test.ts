import {describe,expect,it,vi} from 'vitest';
import {MediaCollectError,MediaCollector,parseMediaConfig} from '../src/prime/media-collect.js';

const CAPABILITY='echo.voice.speak';
const mp3=()=>new Uint8Array(Buffer.concat([Buffer.from('ID3'),Buffer.alloc(100,1)]));

function setup(...origins:string[]){
 const fetchImpl=vi.fn(async(_url:URL|string)=>
  new Response(mp3(),{status:200,headers:{'content-type':'audio/mpeg'}}));
 const config=parseMediaConfig({origins:origins.map((origin,i)=>
  ({prefix:i?'echo.other'+i+'.':'echo.voice.',origin}))});
 const collector=new MediaCollector({config,fetch:fetchImpl as unknown as typeof fetch});
 return {fetchImpl,collect:(audio_url:string)=>collector.collect(CAPABILITY,{audio_url})};
}

async function expectRead(origins:string[],link:string,target:string){
 const {fetchImpl,collect}=setup(...origins);
 await expect(collect(link)).resolves.toMatchObject({type:'audio/mpeg',source:'url'});
 expect(fetchImpl).toHaveBeenCalledTimes(1);
 expect(new URL(String(fetchImpl.mock.calls[0][0])).href).toBe(new URL(target).href);
}

async function expectRefused(origin:string,link:string){
 const {fetchImpl,collect}=setup(origin);
 await expect(collect(link)).rejects.toBeInstanceOf(MediaCollectError);
 expect(fetchImpl).not.toHaveBeenCalled();
}

describe('internal media origins on the default port of their scheme',()=>{
 it.each([
  ['http://anvil:80','/audio/a.mp3','http://anvil/audio/a.mp3'],
  ['http://anvil:80','http://anvil:80/audio/a.mp3','http://anvil/audio/a.mp3'],
  ['http://anvil:80','http://anvil/audio/a.mp3','http://anvil/audio/a.mp3'],
  ['http://127.0.0.1:80','/audio/a.mp3','http://127.0.0.1/audio/a.mp3'],
  ['https://anvil:443','/audio/a.mp3','https://anvil/audio/a.mp3'],
  ['https://anvil:443','https://anvil:443/audio/a.mp3','https://anvil/audio/a.mp3'],
  ['https://anvil:443','https://anvil/audio/a.mp3','https://anvil/audio/a.mp3'],
 ])('with %s reads %s',async(origin,link,target)=>{
  await expectRead([origin],link,target);
 });

 it.each([
  ['http://anvil:80','http://anvil:8080/a.mp3'],
  ['http://anvil:80','http://anvil:443/a.mp3'],
  ['http://anvil:80','http://forge/a.mp3'],
  ['http://anvil:80','https://anvil/a.mp3'],
  ['http://anvil:80','https://anvil:80/a.mp3'],
  ['http://anvil:80','/\\forge/a.mp3'],
  ['https://anvil:443','https://anvil:8443/a.mp3'],
  ['https://anvil:443','https://anvil:80/a.mp3'],
  ['https://anvil:443','https://forge/a.mp3'],
  ['https://anvil:443','http://anvil/a.mp3'],
  ['https://anvil:443','http://anvil:443/a.mp3'],
 ])('with %s refuses %s without a request',async(origin,link)=>{
  await expectRefused(origin,link);
 });

 it('reads the link when another configured address is one URL cannot parse',async()=>{
  const origins=['http://anvil:80','http://10.999.0.1:9000'];
  await expectRead(origins,'/a.mp3','http://anvil/a.mp3');
  await expectRead([...origins].reverse(),'http://anvil/a.mp3','http://anvil/a.mp3');
 });

 it('keeps other ports as they were',async()=>{
  const origin='http://anvil:9000';
  await expectRead([origin],'/a.mp3','http://anvil:9000/a.mp3');
  await expectRead([origin],'http://anvil:9000/a.mp3','http://anvil:9000/a.mp3');
  await expectRead([origin],'http://192.168.1.49:9000/a.mp3','http://anvil:9000/a.mp3');
  await expectRefused(origin,'http://anvil/a.mp3');
  await expectRefused(origin,'http://anvil:9001/a.mp3');
 });

 it('still requires a configured origin to name its port and stores it as written',()=>{
  const parse=(origin:string)=>parseMediaConfig({origins:[{prefix:'echo.voice.',origin}]});
  for(const origin of ['http://anvil','https://anvil'])expect(()=>parse(origin)).toThrow(/port/);
  for(const origin of ['http://anvil:80','https://anvil:443'])
   expect(parse(origin).origins).toEqual([{prefix:'echo.voice.',origin}]);
 });
});
