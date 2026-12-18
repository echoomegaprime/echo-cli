import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {describe,expect,it} from 'vitest';

type Verdict={state:string;text:string;reason:string};
type Probe={ok:true;value:unknown}|{ok:false;error:string};

function load(extra:Record<string,unknown>={}){
 const window:Record<string,unknown>={...extra};
 const document={readyState:'complete',querySelector:()=>null,querySelectorAll:()=>[],addEventListener:()=>{}};
 runInNewContext(readFileSync(join(__dirname,'..','ui','echo-prime','systems.js'),'utf8'),{window,document,console,setTimeout,clearTimeout,MutationObserver:class{observe(){}},Promise});
 return (window.EchoPrimeSystems as {verdicts:(r:Record<string,Probe>)=>Record<string,Verdict>}).verdicts;
}
const ok=(value:unknown):Probe=>({ok:true,value});
const fail=(error:string):Probe=>({ok:false,error});
const healthy={
 health:ok({model:{ok:true,model:'c3po-code:echo-qwen38-abliterated-256k',context_length:262144}}),
 plugins:ok({ecf:{ok:true,status:{eventCount:27867}},crystal:{ok:true,status:{total:12}},esh:{ok:true,status:{version:'0.2.0',policy_mode:'strict'}},personality:{ok:true,status:{service:'echo-voice-gateway'}}}),
 fleet:ok({nodes:[{id:'forge',state:'connected'},{id:'anvil',state:'connected'},{id:'crucible',state:'dormant',reason:'security node, LAN firewalled'}]}),
 swarm:ok({configured:true,available:true}),adk:ok({configured:true,available:true,service:{version:'0.1.0'}}),bots:ok({configured:true,available:true}),
 browser:ok({configured:true,available:false,reason:'ShadowGlass side panel is not connected on the Commander\'s Chrome'}),
};

describe('Echo systems panel verdicts',()=>{
 it('reports every live service with its real state instead of a static "Awaiting connection"',()=>{
  const v=load({EchoPrimeStudio:{}})(healthy);
  expect(v.FORGE).toMatchObject({state:'connected'});expect(v.FORGE.reason).toContain('256K');
  for(const name of ['CONTINUITY','CRYSTAL','ESH','PERSONALITY','SWARM','AGENTS','CREATIVE'])expect(v[name].state,name).toBe('connected');
  expect(v.CRYSTAL.reason).toBe('12 crystals');expect(v.ESH.reason).toBe('v0.2.0 · strict policy');expect(v.AGENTS.reason).toContain('echoBots on');
  expect(v.SHADOWGLASS).toMatchObject({state:'degraded'});expect(v.SHADOWGLASS.reason).toContain('side panel');
  expect(v.NEXUS).toMatchObject({state:'connected',text:'2 of 3 nodes connected · 1 dormant (policy)'});expect(v.NEXUS.reason).toContain('crucible: security node');// dormant is the node's policy, not a fault
 });
 it('names the failure instead of hiding it',()=>{
  const v=load()({...healthy,health:ok({model:{ok:false,error:'FORGE must have only the configured model loaded'}}),plugins:ok({ecf:{ok:false,error:'No SOL mission scope'},crystal:{ok:true,status:{}},esh:{ok:true,status:{}}}),swarm:fail('No answer within 12 s'),adk:ok({configured:false,reason:'Echo ADK is off'})});
  expect(v.FORGE).toMatchObject({state:'degraded',text:'Model not ready'});
  expect(v.CONTINUITY).toMatchObject({state:'offline',reason:'No SOL mission scope'});
  expect(v.PERSONALITY).toMatchObject({state:'off',text:'Not configured'});
  expect(v.SWARM).toMatchObject({state:'offline',text:'Unreachable',reason:'No answer within 12 s'});
  expect(v.AGENTS).toMatchObject({state:'off',reason:'Echo ADK is off'});
  expect(v.CREATIVE.state).toBe('off');
 });
 it('shows only measured readiness and keeps certification separate from availability',()=>{
  const v=load()({...healthy,certforge:ok({configured:true,available:true,reason:'Service reachable; certification is separate'}),music:ok({configured:true,available:true})});
  expect(v.CERTFORGE.state).toBe('connected');
  expect(v.CERTFORGE.reason).toContain('certification is separate');
  expect(v['MUSIC FORGE'].state).toBe('connected');
  const broken=load()({...healthy,certforge:fail('Timeout'),music:ok({configured:false,available:false,reason:'Monitor only'})});
  expect(broken.CERTFORGE.state).toBe('offline');
  expect(broken['MUSIC FORGE']).toMatchObject({state:'off',reason:'Monitor only'});
 });
 it('does not prescribe a desktop tunnel for a failed hosted model registry',()=>{
  const v=load()({...healthy,health:ok({model:{ok:false,error:'FORGE connection unavailable. Start the workspace launcher to restore the private tunnel.'}})});
  expect(v.FORGE.state).toBe('degraded');
  expect(v.FORGE.reason).toMatch(/model endpoint/i);
  expect(v.FORGE.reason).not.toMatch(/launcher/);
 });
 it('treats an unreachable Workspace backend as offline for every Workspace-backed row',()=>{
  const v=load()({...healthy,health:fail('Workspace backend is not connected'),plugins:fail('Workspace backend is not connected'),fleet:fail('Workspace backend is not connected')});
  for(const name of ['FORGE','CONTINUITY','CRYSTAL','ESH','PERSONALITY','NEXUS'])expect(v[name].state,name).toBe('offline');
 });
});

describe('Echo systems account changes',()=>{
 it.each([true,false])('clears owner details and ignores late results when the dialog is open=%s',async open=>{
  const listeners:Record<string,()=>void>={};
  const description={textContent:'Owner summary'};
  const dialog={open:true,querySelector:()=>description};
  const state={title:'Owner diagnostic',textContent:'Connected'};
  let label='Owner diagnostic',note=true;
  const row={dataset:{system:'CERTFORGE',state:'connected',live:'1'},
   setAttribute:(key:string,value:string)=>{if(key==='aria-label')label=value;},
   querySelector:(key:string)=>key==='.system-state'?state:key==='.system-reason'&&note?{remove:()=>{note=false;}}:null};
  const document={readyState:'complete',querySelector:(key:string)=>key==='#systems-dialog'?dialog:null,querySelectorAll:()=>[row],addEventListener:()=>{}};
  let release!:()=>void,started!:()=>void;
  const hold=new Promise<void>(resolve=>{release=resolve;});
  const pending=new Promise<void>(resolve=>{started=resolve;});
  const session={authenticated:true,ownerAccess:true};
  const window={EchoPrimeWorkspace:{enabled:true,session,bridge:{api:async()=>({})}},
   addEventListener:(name:string,callback:()=>void)=>{listeners[name]=callback;}};
  const fetch=async()=>{started();await hold;return {ok:true,json:async()=>({configured:true,available:true,reason:'Late owner diagnostic'})};};
  runInNewContext(readFileSync(join(__dirname,'..','ui','echo-prime','systems.js'),'utf8'),{
   window,document,fetch,console,setTimeout:()=>0,clearTimeout,MutationObserver:class{observe(){}},Promise});
  const systems=(window as typeof window & {EchoPrimeSystems:{refresh:(reason:string)=>Promise<void>}}).EchoPrimeSystems;
  const ownerCheck=systems.refresh('open');
  await pending;
  dialog.open=open;session.ownerAccess=false;
  listeners['echo-account-changed']();
  release();
  await ownerCheck;
  expect(state.title).toBe('');
  expect(label).not.toMatch(/diagnostic/i);
  expect(note).toBe(false);
  expect(row.dataset).not.toHaveProperty('live');
  expect(description.textContent).not.toMatch(/systems connected|checking every|owner summary/i);
  dialog.open=true;
  await systems.refresh('open');
  expect(state.textContent).toBe('Owner only');
  expect(label).toBe('CERTFORGE: Owner only');
 });
});

describe('index.html script wiring',()=>{
 it('loads every module exactly once (a duplicated tag doubles the fleet bar, the model note and every listener)',()=>{
  const html=readFileSync(join(__dirname,'..','ui','echo-prime','index.html'),'utf8');
  const srcs=[...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(m=>m[1]);
  const dups=srcs.filter((s,i)=>srcs.indexOf(s)!==i);
  expect(dups).toEqual([]);
  for(const required of ['fleet.js','models.js','workspace.js','chat.js','speech.js','build.js','brain.js','systems.js','nav.js'])expect(srcs,required).toContain(required);
 });
});
