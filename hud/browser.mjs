import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
const base='../services/echo-swarm-trace/fixtures/',out=process.env.HUD_EVIDENCE_DIR||'./evidence';
await mkdir(out,{recursive:true});
const traces=await Promise.all((await readdir(base)).filter(f=>/^run_\w+\.json$/.test(f)).map(async f=>JSON.parse(await readFile(base+f))));
assert.equal(traces.length,2);
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 function json(data){res.setHeader('content-type','application/json');res.end(JSON.stringify(data))}
 if(req.method!=='GET'){res.writeHead(405);res.end();return}
 if(path==='/api/session')return json({authenticated:true,csrf:'fixture-only'});
 if(path.endsWith('/certificate'))return json({status:'Fixture only'});
 if(path.endsWith('/runs'))return json({runs:traces.map(({run_id,done})=>({run_id,done})),canStart:false});
 const trace=traces.find(t=>path.endsWith('/'+t.run_id));
 if(trace&&path.startsWith('/api/'))return json(trace);
 const file=/^\/swarm-assets\/[A-Za-z0-9.-]+\.(js|css)$/.test(path)?path.split('/').pop():'index.html';
 res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');
 try{res.end(await readFile('../ui/echo-prime/swarm-assets/'+file))}catch{res.writeHead(404);res.end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({args:['--enable-unsafe-swiftshader']});
const errors=[];
try{
 for(const [label,width,height] of [['desktop',1440,980],['mobile',390,844]]){
  const page=await browser.newPage({viewport:{width,height},isMobile:width<500,hasTouch:width<500});
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  for(const t of traces){
   const url=origin+'/swarm/run/'+t.run_id;
   await page.goto(url);
   await page.getByText('Calls started').waitFor();
   const prefix=out+'/'+label+'-'+t.execution_ledger.calls.length+'-';
   for(const name of ['Constellation','Timeline','Claims & dissent','Trinity','Answer']){
    await page.getByRole('button',{name,exact:true}).click();
    if(name==='Constellation'){
     await page.locator('canvas').first().waitFor();
     if(width>500)await page.waitForSelector('.sky>div canvas');
     await page.getByRole('button',{name:'Play',exact:true}).click();
     const stats=await page.evaluate(async()=>{const start=performance.now();let frames=0;while(performance.now()-start<1800){await new Promise(requestAnimationFrame);frames++}return {fps:frames*1000/(performance.now()-start),webgl:!!document.querySelector('.sky>div canvas'),width:innerWidth}});
     console.log(label,stats);await writeFile(prefix+'fps.json',JSON.stringify(stats));
     await page.getByRole('button',{name:'Pause',exact:true}).click();
     await page.getByRole('slider').press('End');
     await page.locator('summary').click();
     await page.getByRole('button',{name:/^seat_01 /}).click();
     await page.locator('dialog').waitFor();
     await page.screenshot({path:prefix+'seat.png',fullPage:true});
     await page.getByText('Close ×').click();
     await page.locator('summary').click();
    }
    if(name==='Timeline')assert.equal(await page.locator('.bar').count(),t.execution_ledger.calls.length);
    if(name==='Trinity'){assert.equal(await page.locator('.judges article').count(),3);assert.equal(await page.getByText('No verdict recorded',{exact:false}).count(),3-t.candidate.trinity_views.length)}
    if(name==='Answer')await page.getByText('Final answer',{exact:true}).waitFor();
    if(name==='Claims & dissent'){
     await page.getByText(/Preserved dissent/).waitFor();
     assert.equal(await page.locator('.panel svg line').count(),t.contradictions.length);
     assert.ok(await page.locator('.panel svg').evaluate(svg=>{
      const v=svg.viewBox.baseVal;
      const links=[...svg.querySelectorAll('line')].map(l=>[l.x1,l.y1,l.x2,l.y2].map(a=>a.baseVal.value.toFixed(2)).join(':'));
      return new Set(links).size===links.length&&[...svg.querySelectorAll('circle')].every(c=>{
       const b=c.getBBox();
       return b.x>=v.x&&b.y>=v.y&&b.x+b.width<=v.x+v.width&&b.y+b.height<=v.y+v.height;
      });
     }),'all claim nodes and distinct conflicts fit the graph');
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' overflow');
    await page.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))));
    await page.screenshot({path:prefix+name.split(' ')[0]+'.png',fullPage:true});
   }
   await page.goto(url+'?t=0');await page.getByRole('button',{name:'Answer',exact:true}).click();
   await page.getByText(/Untimed findings/).waitFor();
   assert.equal(await page.getByText('Final answer',{exact:true}).count(),0);
   await page.screenshot({path:prefix+'rewind.png',fullPage:true});
  }
  for(const signedOut of [false,true]){
   await page.goto(origin+'/swarm/run/'+traces[0].run_id);
   await page.getByText('Calls started').waitFor();
   await page.route('**/api/session',route=>route.fulfill({json:{authenticated:!signedOut,csrf:'changed'}}));
   await page.route('**/hud/runs',route=>route.fulfill({json:{runs:[],canStart:false}}));
   await page.route('**/hud/runs/*',route=>route.fulfill({status:404,json:{}}));
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await page.locator('[role=alert]').waitFor({timeout:3000});
   assert.equal(await page.locator('.layout').count(),0);
   assert.equal(await page.locator('select[aria-label="Run history"] option[value^="run_"]').count(),0);
   await page.unrouteAll();
  }
  await page.close();
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close();server.close()}
if(process.env.CHROME_PATH){
 const audit=createServer(server.listeners('request')[0]);await new Promise(r=>audit.listen(0,'127.0.0.1',r));
 const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));
 const port=probe.address().port;await new Promise(r=>probe.close(r));
 const chrome=await chromium.launch({args:['--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1']});
 try{
  const url='http://127.0.0.1:'+audit.address().port+'/swarm/run/'+traces[0].run_id;
  await promisify(execFile)('./node_modules/.bin/lighthouse',[url,'--quiet','--output=json','--output-path='+out+'/lighthouse.json','--port='+port,'--only-categories=performance,accessibility'],{timeout:100000});
  const data=JSON.parse(await readFile(out+'/lighthouse.json'));
  console.log('Lighthouse',data.categories.performance.score,data.categories.accessibility.score);
 }finally{await chrome.close();audit.close()}
}
