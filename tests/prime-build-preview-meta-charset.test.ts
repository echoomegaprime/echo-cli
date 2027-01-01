import {afterEach,describe,expect,it} from 'vitest';
import {createServer,type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {proxyPreview} from '../src/prime/build.js';

const servers:Server[]=[];
const base='/api/prime/build/'+'a'.repeat(32)+'/preview/';
const accented='Café déjà vu, señor ©';
const latin=Buffer.from(accented,'latin1');
const cyrillic=Buffer.from('cff0e8e2e5f2','hex');

afterEach(async()=>{
 while(servers.length){
  const server=servers.pop()!;server.closeAllConnections();
  await new Promise<void>(resolve=>server.close(()=>resolve()));
 }
});

function page(head:string,words:Buffer){
 return Buffer.concat([
  Buffer.from('<!doctype html><html><head>'+head+'</head><body><p>'),words,
  Buffer.from('</p><a href="/next">Next</a></body></html>')
 ]);
}

async function preview(type:string,body:Buffer){
 const server=createServer((_request,response)=>{
  response.writeHead(200,{'content-type':type});response.end(body);
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));servers.push(server);
 return proxyPreview((server.address() as AddressInfo).port,'',base);
}

/** Reads the data as a browser does: the returned type first, then the page, then UTF-8. */
function decode(result:{data:Buffer;type:string}){
 const named=/charset\s*=["'\s]*([^"';\s/>]+)/i;
 const label=named.exec(result.type)?.[1]??named.exec(result.data.toString('latin1'))?.[1];
 return new TextDecoder(label??'utf-8').decode(result.data);
}

function expectPage(result:{data:Buffer;type:string},words:string){
 const text=decode(result);
 expect(result.type.split(';')[0]).toBe('text/html');
 expect(text).toContain('<p>'+words+'</p>');
 expect(text).not.toContain('�');
 expect(text).toContain('<a href="'+base+'next">');
}

describe('preview character set named in a meta tag',()=>{
 it.each([
  ['<meta charset="windows-1252">',latin,accented],
  ['<META CHARSET=ISO-8859-1 />',latin,accented],
  ["<meta charset='windows-1251'>",cyrillic,'Привет'],
  ['<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1">',latin,accented],
  ['<meta content="text/html;charset=windows-1251" http-equiv=content-type>',cyrillic,'Привет'],
  ['<meta charset="not-a-charset"><meta charset="windows-1251">',cyrillic,'Привет'],
  ['<meta charset="utf-8">',Buffer.from(accented),accented],
  ['<meta charset="utf-16">',Buffer.from(accented),accented]
 ])('reads a page with %s',async(head,words,expected)=>{
  expectPage(await preview('text/html',page(head,words)),expected);
 });

 it('lets the header charset win over the meta tag',async()=>{
  const body=page('<meta charset="windows-1252">',Buffer.from(accented));
  const result=await preview('text/html; charset=utf-8',body);
  expect(result.type).toBe('text/html; charset=utf-8');
  expectPage(result,accented);
 });

 it('lets a UTF-8 byte-order mark win over the meta tag',async()=>{
  const body=page('<meta charset="windows-1252">',Buffer.from(accented));
  const mark=Buffer.from([0xef,0xbb,0xbf]);
  expectPage(await preview('text/html',Buffer.concat([mark,body])),accented);
 });

 it.each([
  '',
  '<!-- <meta charset="windows-1252"> -->',
  '<script>const tag=\'<meta charset="windows-1252">\';</script>',
  '<meta name="description" content="charset=windows-1252">'
 ])('reads UTF-8 and names no charset for the head "%s"',async head=>{
  const result=await preview('text/html',page(head,Buffer.from(accented)));
  expect(result.type).toBe('text/html');
  expect(result.data.toString('utf8')).toContain('<p>'+accented+'</p>');
  expect(result.data.toString('utf8')).toContain('<a href="'+base+'next">');
 });
});
