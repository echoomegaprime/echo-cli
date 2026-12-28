import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer,type IncomingMessage,type Server} from 'node:http';
import {deflateSync,crc32} from 'node:zlib';
import {afterEach,describe,expect,it} from 'vitest';
import {PrimeHub} from '../src/prime/hub.js';
import {startPrimeServer} from '../src/prime/server.js';
import {UploadStore,parseUploadsConfig} from '../src/prime/uploads.js';
import {IMAGE_TEXT_CAP,imageTextShare} from '../src/prime/vision.js';

// A photo attached to a chat used to reach the model as "text not extracted". With `uploads.vision` the on-prem model reads
// it first. The vision endpoint here is a real loopback HTTP server, so the request that leaves Prime is what is asserted.
const chunk=(type:string,data:Buffer)=>{const body=Buffer.concat([Buffer.from(type,'ascii'),data]),len=Buffer.alloc(4),crc=Buffer.alloc(4);len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(body)>>>0);return Buffer.concat([len,body,crc]);};
function png(size=4):Buffer{
 const head=Buffer.alloc(13);head.writeUInt32BE(size,0);head.writeUInt32BE(size,4);head[8]=8;head[9]=2;
 return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',head),chunk('IDAT',deflateSync(Buffer.alloc(size*(1+size*3)))),chunk('IEND',Buffer.alloc(0))]);
}
interface Call {authorization?:string;body:any} // eslint-disable-line @typescript-eslint/no-explicit-any -- asserted request JSON
const cleanup:(()=>Promise<void>|void)[]=[];
afterEach(async()=>{for(const fn of cleanup.splice(0).reverse())await fn();});
const dir=()=>{const path=mkdtempSync(join(tmpdir(),'prime-vision-'));cleanup.push(()=>rmSync(path,{recursive:true,force:true}));return path;};
async function model(answer:(n:number)=>{status?:number;content?:unknown;wait?:Promise<void>}){
 const calls:Call[]=[];
 const server:Server=createServer(async(req:IncomingMessage,res)=>{
  const parts:Buffer[]=[];for await(const part of req)parts.push(part as Buffer);
  calls.push({authorization:req.headers.authorization,body:JSON.parse(Buffer.concat(parts).toString('utf8'))});
  const reply=answer(calls.length);await reply.wait;
  res.writeHead(reply.status??200,{'content-type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:reply.content}}]}));
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 cleanup.push(()=>new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve());}));
 const address=server.address();if(!address||typeof address==='string')throw new Error('no address');
 return {url:`http://127.0.0.1:${address.port}`,calls};
}
function store(url:string,extra:Record<string,unknown>={}){
 const root=dir(),keyFile=join(root,'vision.key');writeFileSync(keyFile,'synthetic-key\n');
 return new UploadStore(parseUploadsConfig({root:join(root,'uploads'),vision:{url,model:'eyes',keyFile,...extra}}));
}
const photo=(s:UploadStore,name='site.png')=>s.ingest('local',{name,type:'image/png',data:png()});

describe('uploads.vision configuration',()=>{
 it('accepts a loopback model and refuses a remote one, unknown fields and a relative key file',()=>{
  const root=dir(),ok={url:'http://127.0.0.1:18743',model:'nexus-prime',keyFile:join(root,'k')};
  expect(parseUploadsConfig({root,vision:ok}).vision).toMatchObject({url:'http://127.0.0.1:18743',model:'nexus-prime'});
  expect(parseUploadsConfig(parseUploadsConfig({root,vision:ok})).vision).toMatchObject({model:'nexus-prime'});
  expect(parseUploadsConfig({root}).vision).toBeUndefined();
  for(const bad of [{...ok,url:'https://api.example.com'},{...ok,url:'http://user:pw@127.0.0.1:1'},{...ok,extra:1},{...ok,keyFile:'k'},{...ok,model:''},'x'])expect(()=>parseUploadsConfig({root,vision:bad})).toThrow(/vision/);
 });
});
describe('an attached photo is read by the on-prem model',()=>{
 it('sends the stored image with the key, and hands the chat what the model saw',async()=>{
  const m=await model(()=>({content:'A wellhead gauge reading 340 PSI.'})),s=store(m.url),meta=await photo(s);
  const read=await s.extractForChat('local',meta.id);
  expect(read.extracted).toBe(true);expect(read.text).toContain('A wellhead gauge reading 340 PSI.');expect(read.text).toMatch(/eyes/);
  expect(m.calls).toHaveLength(1);expect(m.calls[0].authorization).toBe('Bearer synthetic-key');expect(m.calls[0].body.model).toBe('eyes');
  const parts=m.calls[0].body.messages.at(-1).content;
  expect(parts.find((p:{type:string})=>p.type==='image_url').image_url.url).toBe('data:image/png;base64,'+png().toString('base64'));
 });
 it('reads a photo once and reuses the answer',async()=>{
  const m=await model(()=>({content:'A red truck.'})),s=store(m.url),meta=await photo(s);
  const [a,b]=await Promise.all([s.extractForChat('local',meta.id),s.extractForChat('local',meta.id)]);
  expect(a.text).toBe(b.text);await s.extractForChat('local',meta.id);expect(m.calls).toHaveLength(1);
 });
 it('says why when the model fails, invents nothing, and tries again next time',async()=>{
  const m=await model(n=>n===1?{status:503,content:'loading'}:{content:'A blue door.'}),s=store(m.url),meta=await photo(s);
  const failed=await s.extractForChat('local',meta.id);
  expect(failed.extracted).toBe(false);expect(failed.text).toBe('');expect(failed.reason).toMatch(/image not read.*HTTP 503/i);
  expect((await s.extractForChat('local',meta.id)).text).toContain('A blue door.');
 });
 it('treats an empty answer as a failure',async()=>{
  const m=await model(()=>({content:'  '})),s=store(m.url),meta=await photo(s);
  expect(await s.extractForChat('local',meta.id)).toMatchObject({extracted:false,text:''});
 });
 it('stops waiting at the turn deadline, then has the answer ready for the next turn',async()=>{
  let open!:()=>void;const wait=new Promise<void>(resolve=>{open=resolve;});
  const m=await model(()=>({content:'A drill floor.',wait})),s=store(m.url),meta=await photo(s);
  const late=await s.extractForChat('local',meta.id,{signal:AbortSignal.timeout(40)});
  expect(late.extracted).toBe(false);expect(late.reason).toMatch(/still being read/i);
  open();expect((await s.extractForChat('local',meta.id)).text).toContain('A drill floor.');expect(m.calls).toHaveLength(1);
 });
 it('cuts a long description to the caller limit and says so',async()=>{
  const m=await model(()=>({content:'word '.repeat(4000)})),s=store(m.url),meta=await photo(s);
  const read=await s.extractForChat('local',meta.id,{imageChars:900});
  expect(read.text.length).toBeLessThanOrEqual(900);expect(read.truncated).toBe(true);
  expect((await s.extractForChat('local',meta.id)).text.length).toBeLessThanOrEqual(IMAGE_TEXT_CAP);
 });
 it('never lets another account read the photo',async()=>{
  const m=await model(()=>({content:'Private.'})),s=store(m.url),meta=await photo(s);await s.extractForChat('local',meta.id);
  await expect(s.extractForChat('someone-else',meta.id)).rejects.toMatchObject({status:404});
 });
 it('shares the vendor prompt between photos so eight still fit',()=>{
  expect(imageTextShare(1)).toBe(IMAGE_TEXT_CAP);
  for(let n=1;n<=8;n++)expect(imageTextShare(n)*n+n*320).toBeLessThan(12000-1000);
 });
});
describe('uploading from the chat composer',()=>{
 it('starts reading a chat photo as soon as it is uploaded, and leaves a Library upload alone',async()=>{
  const m=await model(()=>({content:'A pump jack.'})),s=store(m.url),ui=dir();writeFileSync(join(ui,'index.html'),'<title>t</title>');
  const srv=await startPrimeServer(new PrimeHub({capabilities:[],uploads:s}),ui,0,{uploads:s});cleanup.push(()=>srv.close());
  const cookie=(await fetch(srv.url)).headers.get('set-cookie')!.split(';')[0];
  const send=(extra:Record<string,string>)=>fetch(srv.url+'/api/prime/uploads',{method:'POST',headers:{cookie,origin:srv.url,'x-prime-request':'1','content-type':'image/png','x-upload-filename':'a.png',...extra},body:png()});
  expect((await send({})).status).toBe(201);await new Promise(resolve=>setTimeout(resolve,60));expect(m.calls).toHaveLength(0);
  const up=await send({'x-upload-purpose':'chat'});expect(up.status).toBe(201);const {id}=await up.json() as {id:string};
  await expect.poll(()=>m.calls.length).toBe(1);
  expect((await s.extractForChat('local',id)).text).toContain('A pump jack.');expect(m.calls).toHaveLength(1);
 });
});
