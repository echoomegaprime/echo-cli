import React,{useEffect,useState,useRef,lazy,Suspense} from 'react';
import {forceSimulation,forceManyBody,forceCollide,forceCenter,forceX,forceY} from 'd3-force';
import {motion,useReducedMotion} from 'framer-motion';
const Space=lazy(()=>import('./space.jsx'));
const palette=['#57ddd2','#a597ff','#ffbc68','#75afff','#f596d1','#e7d97b','#9ce584','#ff957e','#75e2ff'];
const pct=v=>v==null?'—':Math.round(v*100)+'%';
const names=v=>(v||[]).map(x=>typeof x==='string'?x:x.claim||x.id||'').join(' · ')||'None recorded';
export function Atlas({run,f,pick}){
 const [hover,set]=useState(null),[fallback,fail]=useState(false),reduce=useReducedMotion();
 const families=[...new Set(run.assignments.map(p=>p.provider_family))].sort();
 const points=[...run.assignments].sort((a,b)=>families.indexOf(a.provider_family)-families.indexOf(b.provider_family)).map((p,i)=>{
  const [r,n,j]=i<8?[1.85,8,i]:i<22?[2.7,14,i-8]:[3.56,18,i-22];
  const angle=2*Math.PI*j/n+.18;
  const last=f.calls.filter(c=>c.seat_id===p.id).at(-1);
  const circuit=run.execution_ledger.circuits?.[p.provider]?.opened_at;
  return {...p,x:r*Math.cos(angle),y:r*Math.sin(angle),size:.105,shape:p.provider?.endsWith('_session')?'cli':'seat',color:last?.status==='failed'?'#ff506e':palette[families.indexOf(p.provider_family)%9],dim:!!(circuit&&circuit<=f.at)||/circuit/i.test(last?.error_type||'')};
 });
 [...(run.selected_trinity_ids??[]),'planner'].forEach((id,i)=>{
  const a=i*Math.PI*2/3+Math.PI/2;
  points.push({id,x:i===3?-3.42:.55*Math.cos(a),y:i===3?3.28:.55*Math.sin(a),shape:'judge',size:.18,color:i===3?'#a8ccff':'#ffdb8b',model:f.calls.find(c=>c.seat_id===id)?.model});
 });
 const props={points,pick,hover:set,time:f.at,calls:f.calls,animate:!reduce,fallback:()=>fail(true)};
 const simple=reduce||fallback||matchMedia('(max-width: 760px)').matches||!window.WebGL2RenderingContext;
 return <div className="atlas"><div className="sky">
 {simple?<Flat {...props}/>:<Boundary onFail={props.fallback}><Suspense fallback={<Flat {...props}/>}><Space {...props}/></Suspense></Boundary>}
 <span className="hint">{hover?hover.id+' · '+(hover.model||'No model recorded')+' · '+(f.calls.filter(c=>c.seat_id===hover.id).at(-1)?.status||'waiting'):'Select a point to inspect its calls'}</span></div>
 <div className="legend">{families.map((x,i)=><span key={x} style={{color:palette[i%9]}}>● {x}</span>)}<span>◆ Session</span><span>✦ Trinity</span></div>
 <details><summary>Seat directory · {points.length} participants</summary>{points.map(p=><button key={p.id} onClick={()=>pick(p.id)}>{p.id} · {p.model||'Waiting'}</button>)}</details></div>;
}
class Boundary extends React.Component{
 state={failed:false};static getDerivedStateFromError(){return {failed:true}}
 componentDidCatch(){this.props.onFail()}
 render(){return this.state.failed?null:this.props.children}
}
function Flat({points,pick,hover}){
 const el=useRef();
 useEffect(()=>{const ctx=el.current.getContext('2d');ctx.clearRect(0,0,800,800);
 for(const r of [72,185,270,356]){ctx.beginPath();ctx.arc(400,400,r,0,7);ctx.strokeStyle='#42617b';ctx.lineWidth=2;ctx.stroke()}
 for(const p of points){ctx.save();ctx.translate(400+p.x*100,400-p.y*100);ctx.rotate(Math.PI/4);ctx.fillStyle=p.color;ctx.globalAlpha=p.dim?.3:1;ctx.shadowBlur=22;ctx.shadowColor=p.color;ctx.beginPath();if(p.shape==='seat')ctx.arc(0,0,12,0,7);else ctx.rect(-11,-11,22,22);ctx.fill();ctx.restore()}
 },[points]);
 function find(e){const b=el.current.getBoundingClientRect();return points.find(p=>Math.hypot((e.clientX-b.left)/b.width*8-4-p.x,4-(e.clientY-b.top)/b.height*8-p.y)<.28)}
 return <canvas ref={el} width="800" height="800" onPointerMove={e=>hover(find(e))} onClick={e=>{const p=find(e);if(p)pick(p.id)}}/>;
}
export function Timeline({run,f,pick}){
 return <div className="scroll">{f.calls.map(c=><button key={c.call_id} className="bar" onClick={()=>pick(c.seat_id)}>
 <span>{c.seat_id}</span><b>{c.phase}</b><i style={{'--at':100*f.elapsed/(f.duration||1)+'%'}}><em style={{left:100*(c.started_at-run.created_at)/(f.duration||1)+'%',width:Math.max(.6,100*((c.completed_at||f.at)-c.started_at)/(f.duration||1))+'%',background:c.status==='failed'?'#ff637b':'#68e1d0'}}/></i>
 <small>{((c.completed_at||f.at)-c.started_at).toFixed(1)}s</small></button>)}</div>
}
export function Seat({run,f,id,close}){
 const ref=useRef();useEffect(()=>{ref.current.showModal()},[]);
 return <dialog ref={ref} onClose={close}><button onClick={close}>Close ×</button><h2>{id}</h2>
 {f.calls.filter(c=>c.seat_id===id).map(c=><article key={c.call_id}><b>{c.phase} · {c.status}</b><p>{c.model}</p>
 {c.completed_at&&<small>{((c.completed_at-c.started_at)*1000).toFixed(0)} ms · {c.input_tokens_observed??'—'} in / {c.input_tokens_reserved??'—'} reserved · {c.output_tokens_observed??'—'} out / {c.output_tokens_reserved??'—'} reserved · ${c.estimated_cost_usd_reserved?.toFixed(4)??'—'} reserved {c.error_type}</small>}</article>)}
 {(!run.done||f.final)&&['first_pass','retask_results','critique_results','verification_results'].flatMap(k=>(run[k]||[]).filter(s=>s.seat_id===id).map((s,i)=><article key={k+i}><b>{s.phase||k}</b><p>{s.raw_output}</p></article>))}</dialog>
}
function Dissent({run}){return <section><h3>Preserved dissent · {run.dissent?.length||0}</h3>{run.dissent?.map((d,i)=><article key={i}><b>{names(d.dissenting_seats)}</b><p>{d.claim}</p>{d.reason_rejected}</article>)}</section>}
export function Claims({run}){
 const nodes=(run.claim_clusters||[]).map((c,i)=>{const a=run.finding_bus?.find(b=>c.matching_finding_ids?.includes(b.finding_id)||b.claim===c.canonical_claim);return {...c,i,a,r:6+10*(a?.importance||0)}});
 // A conflicting statement need not be the canonical wording of any cluster.
 const endpoint=(claims,seats)=>{
  if(!claims?.length)return null;
  const claim=claims[0],existing=nodes.find(n=>n.cluster_id&&n.canonical_claim===claim);
  if(existing)return existing;
  const a=run.finding_bus?.find(b=>b.claim===claim&&seats?.includes(b.seat_id));
  const n={i:nodes.length,canonical_claim:claim,a,r:8,seats};
  nodes.push(n);return n;
 };
 const edges=(run.contradictions||[]).map(c=>[endpoint(c.supporting_claims,c.supporting_seats),endpoint(c.opposing_claims,c.opposing_seats)]);
 forceSimulation(nodes).force('charge',forceManyBody().strength(-65)).force('collision',forceCollide(d=>d.r+5)).force('center',forceCenter(300,155)).force('x',forceX(300).strength(.065)).force('y',forceY(155).strength(.14)).stop().tick(100);
 const left=Math.min(0,...nodes.map(n=>n.x-n.r-6)),top=Math.min(0,...nodes.map(n=>n.y-n.r-6));
 const width=Math.max(600,...nodes.map(n=>n.x+n.r+6))-left,height=Math.max(310,...nodes.map(n=>n.y+n.r+6))-top;
 const [chosen,select]=useState(0),node=nodes[chosen];
 return <div className="scroll"><svg viewBox={[left,top,width,height].join(' ')} aria-label="Claims by importance and confidence">
 {edges.map(([a,b],i)=>a&&b?<line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#ff5675" strokeWidth="2"/>:null)}
 {nodes.map(n=><g key={n.i} onClick={()=>select(n.i)}><circle cx={n.x} cy={n.y} r={n.r} stroke={chosen===n.i?'white':'none'} fill={(n.a?.confidence??0)>.7?'#59e3cc':'#ffc67d'}/><text x={n.x} y={n.y+3} textAnchor="middle" fontSize="9">{n.i+1}</text></g>)}</svg>
 {node&&<><select aria-label="Claim" value={chosen} onChange={e=>select(+e.target.value)}>{nodes.map(n=><option key={n.i} value={n.i}>Claim {n.i+1}</option>)}</select><p>{node.canonical_claim}</p>{node.a?node.a.seat_id+' · '+node.a.model+' · '+pct(node.a.confidence):'No direct attribution recorded'}</>}
 <h3>Contradictions</h3>{run.contradictions?.map((c,i)=><article key={i}>{c.topic}<p>{names(c.supporting_claims)} ↔ {names(c.opposing_claims)}</p>{c.resolution}</article>)}<Dissent run={run}/></div>
}
export function Verdict({run,judges}){
 const reduce=useReducedMotion(),r=run.result||{};
 return <div className="scroll">{judges&&<div className="judges">{(run.selected_trinity_ids??[]).map((id,i)=>{
 const j=run.candidate?.trinity_views?.find(x=>x.seat_id===id);
 return <motion.article key={id} initial={reduce?false:{opacity:0,y:-12}} animate={{opacity:1,y:0}} transition={{delay:i*.1}}><b>{id} · {pct(j?.confidence)}</b><p>{run.execution_ledger.calls.find(c=>c.seat_id===id)?.model}</p>{j?<>{j.answer}{['supported_claims','weak_claims','unresolved'].map(k=><p key={k}><b>{k.replace('_',' ')}</b><br/>{names(j[k])}</p>)}</>:'No verdict recorded'}</motion.article>})}</div>}
 <h2>{judges?'Fused verdict · '+run.fusion_passes+' passes':'Final answer'}</h2><div className="confidence" style={{'--p':pct(r.confidence)}}><span>{pct(r.confidence)}</span></div><p>{r.answer||'No final answer recorded'}</p>
 {r.major_findings?.map((m,i)=><article key={i}><b>{m.seat_id} · {m.model} · {pct(m.confidence)}</b><p>{m.claim}</p></article>)}<Dissent run={run}/></div>
}
