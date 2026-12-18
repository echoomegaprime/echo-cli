import {afterEach,expect,it,vi} from 'vitest';
import {certStatus,musicStatus} from '../src/prime/system-status.js';

afterEach(()=>vi.unstubAllGlobals());
const identity={service:'echo-mforge-gateway',service_name:'echo-music-forge',version:'1',ok:true,status:'ok'};
const local='http://127.0.0.1:8123';
it('requires both Music Forge identity and independent readiness on the same gateway',async()=>{
 const requests:string[]=[];
 vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{
  requests.push(url);
  expect(init.redirect).toBe('error');
  expect(init.credentials).toBe('omit');
  return Response.json(url.endsWith('/health')?identity:{ready:true});
 });
 expect((await musicStatus(local)).available).toBe(true);
 expect(requests).toEqual([local+'/health',local+'/ready']);
});
it.each(['echo-voice-gateway','echo-music-forge-legacy'])('rejects an unrelated healthy listener: %s',async service=>{
 vi.stubGlobal('fetch',async()=>Response.json({...identity,service,ready:true}));
 expect((await musicStatus(local)).available).toBe(false);
});
it('does not promote a live but degraded gateway or follow a non-loopback target',async()=>{
 vi.stubGlobal('fetch',async()=>Response.json({...identity,ready:false}));
 expect((await musicStatus(local)).available).toBe(false);
 for(const input of ['https://example.org','http://127.0.0.1:80/path','http://u@127.0.0.1:8123','']){
  expect(await musicStatus(input)).toMatchObject({configured:false,available:false});
 }
});
it.each([{status:'degraded'},{service:'other'},{service_name:'other'},{ok:false}])('rejects contradictory readiness: %j',async fields=>{
 vi.stubGlobal('fetch',async(url:string)=>Response.json(url.endsWith('/health')?identity:{ready:true,...fields}));
 expect((await musicStatus(local)).available).toBe(false);
});
it('keeps a reachable but NOT_READY CertForge separate from availability and filters fields',async()=>{
 vi.stubGlobal('fetch',async()=>Response.json({service:'echo-certification-forge',customer_surface:'LIVE',release_verdict:'NOT_READY',unrelated:'private'}));
 const status=await certStatus();
 expect(status).toMatchObject({configured:true,available:false});
 expect(status.reason).toContain('NOT_READY');
 expect(JSON.stringify(status)).not.toContain('private');
});
it('fails closed for HTML, wrong-service, oversize, or timed out responses',async()=>{
 for(const value of [new Response('<html>'),Response.json({service:'other',customer_surface:'LIVE'}),Response.json({service:'echo-certification-forge',customer_surface:'LIVE',extra:'x'.repeat(100000)})]){
  vi.stubGlobal('fetch',async()=>value);
  expect((await certStatus()).available).toBe(false);
 }
 vi.stubGlobal('fetch',async()=>{throw new DOMException('no answer','TimeoutError');});
 expect((await certStatus()).available).toBe(false);
});
