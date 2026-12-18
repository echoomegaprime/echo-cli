/** Read-only owner diagnostics. Never relay incoming headers, redirects, or raw upstream data. */
type Status = {configured:boolean;available:boolean;reason:string};
const unavailable = (reason:string, configured=true):Status => ({configured,available:false,reason});
async function statusJson(url:string, parent?:AbortSignal):Promise<Record<string,unknown>> {
 const deadline=AbortSignal.timeout(4000);
 const signal=parent?AbortSignal.any([parent,deadline]):deadline;
 const response=await fetch(url,{signal,redirect:'error',credentials:'omit',cache:'no-store',headers:{accept:'application/json'}});
 if(response.status!==200||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')||!response.body){
  await response.body?.cancel();
  throw new Error('Invalid status response');
 }
 const reader=response.body.getReader();
 const chunks:Uint8Array[]=[];
 let bytes=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   bytes+=value.byteLength;
   if(bytes>65536){await reader.cancel();throw new Error('Oversized status response');}
   chunks.push(value);
  }
 }finally{reader.releaseLock();}
 const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(!body||typeof body!=='object'||Array.isArray(body))throw new Error('Invalid status payload');
 return body;
}
export async function certStatus(signal?:AbortSignal):Promise<Status>{
 try{
  const data=await statusJson('https://cert-api.echosforge.com/v1/status',signal);
  if(data.service!=='echo-certification-forge'||data.customer_surface!=='LIVE')return unavailable('CertForge did not confirm a live service.');
  if(data.release_verdict==='NOT_READY')
   return unavailable('CertForge status is live, but its release verdict is NOT_READY. This does not certify the Prime release.');
  return {configured:true,available:true,reason:'CertForge status is live. This does not certify the Prime release.'};
 }catch{return unavailable('Could not verify the CertForge status service.');}
}
export async function musicStatus(base:string|undefined, signal?:AbortSignal):Promise<Status>{
 // Owner-provisioned loopback gateway only. The public monitor and voice service are not gateways.
 if(!base)return unavailable('Set the Music Forge gateway on the Workspace host. The monitor alone cannot confirm readiness.',false);
 if(!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/?$/.test(base)||Number(base.split(':')[2].replace('/',''))>65535)
  return unavailable('Music Forge requires an approved local gateway address.',false);
 const origin=new URL(base).origin;
 try{
  const health=await statusJson(origin+'/health',signal);
  if(health.service!=='echo-mforge-gateway'||health.service_name!=='echo-music-forge')return unavailable('The configured service is not the Music Forge gateway.');
  if(health.ok!==true||health.status!=='ok'||typeof health.version!=='string'||!health.version.trim())return unavailable('Music Forge gateway health is degraded.');
  const ready=await statusJson(origin+'/ready',signal);
  if(ready.ready!==true||('ok' in ready&&ready.ok!==true)||
    ('status' in ready&&ready.status!=='ok'&&ready.status!=='ready')||
    ('service' in ready&&ready.service!==health.service)||
    ('service_name' in ready&&ready.service_name!==health.service_name))
   return unavailable('Music Forge is not ready to accept jobs.');
  return {configured:true,available:true,reason:'Gateway health and readiness verified. No job submitted.'};
 }catch{return unavailable('Music Forge health or readiness could not be verified.');}
}
