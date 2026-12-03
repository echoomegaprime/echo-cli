export function frame(run,seconds) {
 const start=run.created_at, all=run.execution_ledger?.calls??[];
 const duration=Math.max(0,(run.updated_at||start)-start,...all.map(c=>(c.completed_at||c.started_at)-start));
 const elapsed=Number.isFinite(seconds)?Math.min(duration,Math.max(0,seconds)):duration;
 const at=start+elapsed,final=!!run.done&&elapsed>=duration;
 const calls=all.filter(c=>c.started_at<=at).map(c=>c.completed_at&&c.completed_at<=at?c:{
  seat_id:c.seat_id,call_id:c.call_id,phase:c.phase,started_at:c.started_at,model:c.model,provider:c.provider,status:'running'
 });
 return {calls,elapsed,duration,final,at};
}
export function events(onTrace) {
 let buffer='';
 return part=>{
  buffer+=part;
  if(buffer.length>8*1024*1024)throw Error('Trace too large');
  const blocks=buffer.split(/\r?\n\r?\n/);
  buffer=blocks.pop();
  for(const block of blocks){
   const lines=block.split(/\r?\n/);
   if(lines.some(l=>/^event:\s*trace$/.test(l)))
    onTrace(JSON.parse(lines.filter(l=>l.startsWith('data:')).map(l=>l.slice(5)).join('\n')));
  }
 };
}
