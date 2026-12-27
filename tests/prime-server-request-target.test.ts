import {it,expect} from 'vitest';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
it('answers an unparsable request target with 400 and keeps the server process running',()=>{
 const dir=mkdtempSync(join(tmpdir(),'prime-target-'));
 writeFileSync(join(dir,'index.html'),'Prime');
 const serverModule=new URL('../src/prime/server.ts',import.meta.url).href;
 const hubModule=new URL('../src/prime/hub.ts',import.meta.url).href;
 const script=`
  import {request} from 'node:http';
  import {startPrimeServer} from ${JSON.stringify(serverModule)};
  import {PrimeHub} from ${JSON.stringify(hubModule)};
  const dir=${JSON.stringify(dir)};
  const server=await startPrimeServer(new PrimeHub({capabilities:[]}),dir,0);
  const {hostname,port}=new URL(server.url);
  // The path goes out exactly as given; fetch would normalize or refuse these targets.
  const send=(path,headers={})=>new Promise((resolve,reject)=>{
   const req=request({hostname,port,path,headers},r=>{
    r.resume();resolve({status:r.statusCode,cookie:r.headers['set-cookie']?.[0]??''});
   });
   req.on('error',reject);
   req.setTimeout(2000,()=>req.destroy(new Error('No answer for '+path)));
   req.end();
  });
  try{
   const broken=[];
   for(const path of ['//','//?q=1','//['])broken.push((await send(path)).status);
   const foreign=[];
   for(const path of ['/','//'])foreign.push((await send(path,{host:'other.example'})).status);
   const page=await send('/'),cookie=page.cookie.split(';')[0];
   const status=await send('/api/status',{cookie,'x-prime-request':'1'});
   const anonymous=await send('/api/status'),missing=await send('/missing.txt');
   console.log(JSON.stringify({
    broken,foreign,page:page.status,sessionCookie:cookie.startsWith('echo_prime='),
    status:status.status,anonymous:anonymous.status,missing:missing.status,
   }));
  }finally{await server.close();}
 `;
 try{
  const args=['--import','tsx','--input-type=module','-e',script];
  const child=spawnSync(process.execPath,args,{encoding:'utf8',timeout:15000,windowsHide:true});
  expect({exit:child.status,diagnostic:child.stderr}).toEqual({exit:0,diagnostic:''});
  expect(JSON.parse(child.stdout.trim())).toEqual({
   broken:[400,400,400],foreign:[403,403],page:200,sessionCookie:true,
   status:200,anonymous:403,missing:404,
  });
 }finally{rmSync(dir,{recursive:true,force:true});}
},20000);
