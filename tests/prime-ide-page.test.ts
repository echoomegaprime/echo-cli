import {describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {PrimeHub} from '../src/prime/hub.js';
import {startPrimeServer} from '../src/prime/server.js';

// The Echo IDE page (draft #50). The Prime server only serves files named in its asset map,
// so a page file alone answers 404; these tests pin the route, the sitemap entry and the nav link.
const ui=fileURLToPath(new URL('../ui/echo-prime/',import.meta.url));

describe('Echo IDE page at /ide',()=>{
 it('is served at /ide and /ide.html as HTML',async()=>{
  const server=await startPrimeServer(new PrimeHub({capabilities:[]}),ui,0);
  try{
   for(const path of ['/ide','/ide.html']){
    const response=await fetch(server.url+path);
    expect(response.status,path).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    const html=await response.text();
    expect(html).toContain('<h1>Echo IDE.</h1>');
    expect(html).toContain('href="/privacy.css"');
   }
  }finally{await server.close();}
 });
 it('is listed in the sitemap',()=>{
  expect(readFileSync(new URL('../ui/echo-prime/sitemap.xml',import.meta.url),'utf8')).toContain('<loc>https://echoomegaprime.com/ide</loc>');
 });
 it('is linked from the sidebar as a nav item',()=>{
  const html=readFileSync(new URL('../ui/echo-prime/index.html',import.meta.url),'utf8');
  // Attribute order does not matter; nav.js placement is covered by prime-nav-ui.test.ts.
  const links=[...html.matchAll(/<a\b[^>]*>/g)].map(m=>m[0]);
  // Each attribute must follow whitespace, so data-id, data-class or data-href never stand in for it.
  const ide=links.filter(tag=>/\sid="open-ide"/.test(tag));
  expect(ide).toHaveLength(1);
  expect(ide[0]).toMatch(/\sclass="(?:[^"]*\s)?nav-item(?:\s[^"]*)?"/);
  expect(ide[0]).toMatch(/\shref="\/ide"/);
 });
});
