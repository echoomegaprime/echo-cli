import React,{useState,useEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {frame,events,runPath} from './replay.mjs';
import {submitter} from './submit.mjs';
import {Atlas,Seat,Timeline,Claims,Verdict} from './views.jsx';
import './hud.css';
const api='/api/prime/hud/',tabs=['Constellation','Timeline','Claims & dissent','Trinity','Answer'];
const id=location.pathname.match(/^\/swarm\/run\/(run_[a-f0-9]{32})$/)?.[1];
const time=new URLSearchParams(location.search).get('t');
const clock=n=>Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0');
function App(){
 const [index,list]=useState(null),[run,show]=useState(null),[cert,badge]=useState(null),[error,warn]=useState(''),[sending,send]=useState(false),[question,ask]=useState(''),[retry,reload]=useState(0),[notice,note]=useState('');
 const headers=useRef({'X-Prime-Request':'1'}),generation=useRef(0),flight=useRef(null);
 if(!flight.current)flight.current=submitter({
  post:async objective=>(await request(api+'runs',{method:'POST',body:JSON.stringify({objective})})).json(),
  generation:()=>generation.current,hidden:()=>document.hidden,open:run_id=>location.assign('/swarm/run/'+run_id),
  sending:send,notice:note,warn,refresh:()=>reload(x=>x+1)});
 async function request(path,init={}){
  const r=await fetch(path,{...init,credentials:'same-origin',cache:'no-store',headers:headers.current});
  if(!r.ok){
   if([401,403].includes(r.status)){show(null);list(null);ask('')}
   throw Error(({401:'Sign in to Prime first.',403:'No access to this request.',404:'Run unavailable.',409:'Swarm busy: certification in progress',429:'Run limit reached. Try again later.'})[r.status]||'Swarm unavailable. Check your run history before retrying.');
  }
  return r;
 }
 useEffect(()=>{
  const control=new AbortController(),signal=control.signal;
  function reset(){
   control.abort();generation.current++;
   show(null);list(null);badge(null);ask('');warn('');send(flight.current.busy());
   headers.current={'X-Prime-Request':'1'};
   if(!document.hidden)reload(x=>x+1);
  }
  async function connect(){
   warn('');
   const session=await (await request('/api/session',{signal})).json();
   signal.throwIfAborted();
   if(!session.authenticated)throw Error('Sign in to Prime first.');
   headers.current={'X-Prime-Request':'1','X-Echo-CSRF':session.csrf,'Content-Type':'application/json'};
   const read=async p=>(await request(api+p,{signal})).json();
   const records=await read('runs');signal.throwIfAborted();list(records);
   read('certificate').then(v=>{if(!signal.aborted)badge(v)}).catch(()=>{});
   if(!id)return;
   const path='runs/'+id;
   let done=false;
   function update(v){signal.throwIfAborted();if(v.run_id!==id)throw Error('Unexpected trace');done=v.done;show(v)}
   update(await read(path));if(done)return;
   const stream=await request(api+path+'/events',{signal});
   const parse=events(update),reader=stream.body.pipeThrough(new TextDecoderStream()).getReader();
   try{while(!done){const part=await reader.read();if(part.done)break;parse(part.value)}}finally{await reader.cancel()}
   if(!done)throw Error('Stream interrupted. Reconnect to resume.');
  }
  // A dropped or revoked stream must not leave the last private snapshot on screen: clear it, and
  // Reconnect re-checks the session and ownership before anything is shown again.
  connect().catch(e=>{if(!signal.aborted){show(null);list(null);warn(e.message)}});
  const restore=e=>{if(e.persisted)reset()};
  window.addEventListener('pageshow',restore);
  window.addEventListener('focus',reset);
  document.addEventListener('visibilitychange',reset);
  return ()=>{control.abort();window.removeEventListener('pageshow',restore);window.removeEventListener('focus',reset);document.removeEventListener('visibilitychange',reset)};
 },[retry]);
 function start(e){
  e.preventDefault();if(!question.trim()||sending||!index?.canStart||index.busy)return;
  note('');flight.current.start(question.trim());
 }
 return <main><header><a href="/">◈　ECHO PRIME</a><span> /　 SWARM</span><span className="badge" title={cert?.releaseSha}>◇ {cert?.verificationUrl?<a href={cert.verificationUrl} rel="noopener noreferrer" target="_blank">{cert.status}</a>:cert?.status||'Certificate unverified'}</span></header>
 <div className="top"><div><small>MAXIMALIST　 /　 FUSION</small><h1>Swarm <i>observatory</i></h1></div>
 <select aria-label="Run history" value={id||''} onChange={e=>location.assign(runPath(e.target.value,index?.runs))}><option value="">New question</option>
 {index?.runs?.map(r=><option key={r.run_id} value={r.run_id}>{r.run_id.slice(4,12)} · {r.done?'Replay':'Open'}</option>)}</select></div>
 {error&&<p role="alert">{error} <button onClick={()=>reload(n=>n+1)}>Reconnect</button></p>}
 {notice&&<p role="status">{notice}</p>}
 {index&&<form onSubmit={start}><input placeholder="Ask the Swarm a question…" aria-label="Question" value={question} maxLength={4000} onChange={e=>ask(e.target.value)} disabled={!index.canStart||index.busy||sending}/><button disabled={!index.canStart||index.busy||sending||!question.trim()}>{sending?'Submitting…':'Ask the Swarm ↗'}</button></form>}
 {index&&<p className="note">{index.busy?'Swarm busy: certification in progress':index.reason||(!index.canStart?'Starting a run requires Commander approval.':'One run · up to $3 · usually 4–7 minutes')}</p>}
 {run?<Dashboard run={run}/>:!error&&<section className="empty"><h2>{!index||id?'Loading session…':index.runs.length?'Choose a run to replay':'No runs yet'}</h2>Only your permitted runs appear here.</section>}</main>
}
function Dashboard({run}){
 const [tab,set]=useState(0),[seat,pick]=useState(null),[pos,seek]=useState(time!==null&&Number.isFinite(+time)?+time:null),[playing,play]=useState(false);
 const f=frame(run,run.done?pos:null),calls=f.calls;
 function scrub(t){const at=t>=f.duration-.01?f.duration:t;seek(at);history.replaceState(null,'',location.pathname+'?t='+at)}
 useEffect(()=>{if(!playing)return;const timer=setInterval(()=>{seek(p=>Math.min(f.duration,(p??0)+.25))},250);return ()=>clearInterval(timer)},[playing,f.duration]);
 useEffect(()=>{if(playing&&f.final){play(false);scrub(f.duration)}},[playing,f.final]);
 const sum=k=>calls.reduce((n,c)=>n+(+c[k]||0),0),tokens=sum('input_tokens_observed'),cost=sum('estimated_cost_usd_reserved');
 const available=!run.done||f.final;
 return <><nav>{tabs.map((name,i)=><button key={name} aria-pressed={i===tab} onClick={()=>set(i)}>{name}</button>)}</nav>
 <div className="layout"><section className="panel">
 <div className="label"><small>{run.done?'REPLAY':'LIVE'}　/　{run.run_id.slice(4,12)}</small><small>{f.final?run.status:calls.at(-1)?.phase||'Starting'}</small></div>
 {tab===0?<Atlas run={run} f={f} pick={pick}/>:tab===1?<Timeline run={run} f={f} pick={pick}/>:!available?<p>Untimed findings stay hidden until the end of the replay.</p>:tab===2?<Claims run={run}/>:<Verdict run={run} judges={tab===3}/>}
 </section><aside><small>RUN TELEMETRY</small>
 <h2>{clock(f.elapsed)} <small>elapsed</small></h2>
 {[['Seats',run.assignments.length],['Families',new Set(run.assignments.map(a=>a.provider_family)).size],['Calls started',calls.length],['Completed',calls.filter(c=>c.status==='completed').length],['Failed',calls.filter(c=>c.status==='failed').length]].map(([k,v])=><div className="stat" key={k}>{k}<b>{v}</b></div>)}
 <p>Input · {tokens.toLocaleString()} / 500K</p><progress value={tokens} max="500000"/>
 <p>Reserved · ${cost.toFixed(3)} / $3</p><progress value={cost} max="3"/>
 <p>Output · {sum('output_tokens_observed').toLocaleString()} tokens</p></aside></div>
 {run.done&&<footer><button onClick={()=>{if(!playing&&f.final)scrub(0);else scrub(f.elapsed);play(!playing)}}>{playing?'Pause':'Play'}</button>{clock(f.elapsed)}<input type="range" aria-label="Replay time" min="0" max={f.duration} step=".01" value={f.elapsed} onChange={e=>{play(false);scrub(+e.target.value)}}/>{clock(f.duration)}</footer>}
 {seat&&<Seat run={run} id={seat} f={f} close={()=>pick(null)}/>}</>
}
createRoot(document.getElementById('root')).render(<App/>);
