import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it, vi} from 'vitest';
import {PrimeHub, type SdkBroker} from '../src/prime/hub.js';
import {defaultMediaConfig} from '../src/prime/media-collect.js';

const GENERATE='echo.elevenlabs.music_generation.generate';
const STREAM='echo.elevenlabs.music_generation.stream_compose';

function hubWith(localRoots:string[]=[]){
 const invoke=vi.fn(async()=>({}));
 const sdk:SdkBroker={
  search:async()=>[],
  read:async id=>({registration_state:'registered',health_status:'green',capability:{id}}),
  invoke,
 };
 const mediaConfig={...defaultMediaConfig(),localRoots};
 return {hub:new PrimeHub({capabilities:[],sdk,mediaConfig}),invoke};
}

describe.each([GENERATE,STREAM])('the music length of %s without media.localRoots',name=>{
 it.each([
  ['null',{music_length_ms:null}],
  ['an empty string',{music_length_ms:''}],
  ['a blank string',{music_length_ms:'  '}],
  ['a missing field',{}],
 ])('refuses %s, because the model picks the length',async(_label,length)=>{
  const {hub,invoke}=hubWith();
  await expect(hub.prepare({target:'sdk',name,arguments:{prompt:'x',...length}}))
   .rejects.toThrow(/media\.localRoots.*whose length the model picks/);
  expect(invoke).not.toHaveBeenCalled();
 });
 it('refuses a track that is too long and names its length',async()=>{
  const {hub,invoke}=hubWith();
  await expect(hub.prepare({target:'sdk',name,arguments:{prompt:'x',music_length_ms:120000}}))
   .rejects.toThrow(/media\.localRoots.*of 120 s/);
  expect(invoke).not.toHaveBeenCalled();
 });
 it.each([20000,'20000'])('accepts the short length %j unchanged',async length=>{
  const {hub,invoke}=hubWith(),args={prompt:'x',music_length_ms:length};
  const ticket=await hub.prepare({target:'sdk',name,arguments:args});
  expect(ticket.request.arguments).toEqual({prompt:'x',music_length_ms:length});
  expect(invoke).not.toHaveBeenCalled();
 });
});

describe('the music length with media.localRoots',()=>{
 it('accepts null and sets the save path below the media root',async()=>{
  const root=join(tmpdir(),'prime-music-length'),{hub,invoke}=hubWith([root]);
  const args={prompt:'x',music_length_ms:null};
  const ticket=await hub.prepare({target:'sdk',name:GENERATE,arguments:args});
  expect(ticket.request.arguments).toMatchObject({
   ...args,_save_to:join(root,'elevenlabs',ticket.requestId+'.mp3'),
  });
  expect(invoke).not.toHaveBeenCalled();
 });
});
