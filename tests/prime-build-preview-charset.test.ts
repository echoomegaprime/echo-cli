import {afterEach,describe,expect,it} from 'vitest';
import {createServer,type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {proxyPreview} from '../src/prime/build.js';

const servers:Server[]=[];
const base='/api/prime/build/'+'a'.repeat(32)+'/preview/';
const accented='Café déjà vu, señor ©';
const page='<p>'+accented+'</p><a href="/next">Next</a>';

afterEach(async()=>{
 while(servers.length){
  const server=servers.pop()!;server.closeAllConnections();
  await new Promise<void>(resolve=>server.close(()=>resolve()));
 }
});

async function preview(type:string,body:Buffer,status=200){
 const server=createServer((_request,response)=>{
  response.writeHead(status,{'content-type':type});response.end(body);
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));servers.push(server);
 return proxyPreview((server.address() as AddressInfo).port,'',base);
}

/** Reads the data the way a browser does: with the character set named in the returned type. */
function decode(result:{data:Buffer;type:string}){
 const label=/^[^;]+; charset=(\S+)$/.exec(result.type)?.[1];
 expect(label).toBeDefined();
 return new TextDecoder(label).decode(result.data);
}

describe('preview character set',()=>{
 it('keeps a declared utf-8 charset for HTML and JavaScript',async()=>{
  const html=await preview('text/html; charset=utf-8',Buffer.from(page));
  expect(html.type).toBe('text/html; charset=utf-8');
  expect(decode(html)).toContain('<p>'+accented+'</p>');
  expect(decode(html)).toContain('<a href="'+base+'next">');

  const code='const word="'+accented+'";fetch("/api/data");';
  const script=await preview('text/javascript;charset="UTF-8"',Buffer.from(code));
  expect(script.type).toBe('text/javascript; charset=utf-8');
  expect(decode(script)).toBe(code.replace('/api/data',base+'api/data'));
 });

 it('reads rewritten text in the declared iso-8859-1 charset',async()=>{
  for(const type of ['Text/HTML; Charset=ISO-8859-1','text/html ; charset="iso-8859-1"']){
   const result=await preview(type,Buffer.from(page,'latin1')),text=decode(result);
   expect(result.type.split(';')[0]).toBe('text/html');
   expect(text).toContain('<p>'+accented+'</p>');
   expect(text).not.toContain('�');
   expect(text).toContain('<a href="'+base+'next">');
  }
 });

 it('passes iso-8859-1 plain text unchanged with a matching charset',async()=>{
  const body=Buffer.from(accented+' "/next"','latin1');
  const result=await preview('text/plain; charset=iso-8859-1',body);
  expect(result.type.split(';')[0]).toBe('text/plain');
  expect(result.data).toEqual(body);
  expect(decode(result)).toBe(accented+' "/next"');
 });

 it('still previews HTML with an unrecognised charset label',async()=>{
  const result=await preview('text/html; charset=not-a-charset',Buffer.from(page),404);
  expect(result.status).toBe(404);
  expect(result.type).toBe('text/html; charset=utf-8');
  expect(decode(result)).toContain('<p>'+accented+'</p>');
  expect(decode(result)).toContain('<a href="'+base+'next">');
 });

 it('adds no charset when the app declares none',async()=>{
  const image=Buffer.from([0x89,0x50,0x4e,0x47,0,1,2,255]);
  expect(await preview('image/png',image)).toEqual({status:200,data:image,type:'image/png'});
  expect((await preview('text/html',Buffer.from(page))).type).toBe('text/html');
 });
});
