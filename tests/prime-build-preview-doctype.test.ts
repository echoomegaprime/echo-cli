import {afterEach,describe,expect,it} from 'vitest';
import {createServer,type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {proxyPreview} from '../src/prime/build.js';

const servers:Server[]=[];
const base='/api/prime/build/'+'a'.repeat(32)+'/preview/';

afterEach(async()=>{while(servers.length){const server=servers.pop()!;server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}});

async function preview(body:string){
 const server=createServer((_request,response)=>{response.setHeader('content-type','text/html');response.end(body);});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 servers.push(server);
 return (await proxyPreview((server.address() as AddressInfo).port,'',base)).data.toString('utf8');
}

describe('preview doctype and base placement',()=>{
 it('preserves doctypes and puts one base before the first resource',async()=>{
  for(const doctype of ['<!doctype html>','<!DOCTYPE HTML>','<!DOCTYPE html PUBLIC "sample-public" "/legacy.dtd">']){
   const html=await preview('  <!-- before -->'+doctype+'\n<html><head><base href="/app/"><link rel="stylesheet" href="/style.css"></head><body><a href="/next">Next</a></body></html>');
   expect(html).toContain(doctype);
   expect(html.indexOf(doctype)).toBeLessThan(html.indexOf('<base href="'+base+'">'));
   expect(html.indexOf('<base href="'+base+'">')).toBeLessThan(html.indexOf('<link'));
   expect(html.match(/<base\b/gi)).toHaveLength(1);
   expect(html).not.toContain('<base href="/app/">');
   expect(html).not.toMatch(/http-equiv\s*=\s*["']?refresh/i);
  }
 });

 it('places the base before a resource without a head or doctype',async()=>{
  const html=await preview('<html><body><img src="/image.png"><script src="/app.js"></script></body></html>');
  expect(html).not.toMatch(/<!doctype\b/i);
  expect(html.indexOf('<base href="'+base+'">')).toBeLessThan(html.indexOf('<img'));
  expect(html.match(/<base\b/gi)).toHaveLength(1);
 });
});
