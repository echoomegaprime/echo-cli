// One paid run submission at a time. The page may reset (focus or tab switch) while the POST is still in
// flight; the gate starts the run regardless, so its outcome is always reported and never silently dropped.
export function submitter({post,generation,hidden,open,sending,notice,warn,refresh}){
 let busy=false;
 return {
  busy:()=>busy,
  async start(objective){
   if(busy)return;
   busy=true;sending(true);
   const turn=generation();
   let id,failure;
   try{
    const r=await post(objective);
    if(!/^run_[a-f0-9]{32}$/.test(r.run_id))throw Error('Check run history for confirmation.');
    id=r.run_id;
   }catch(e){failure=e}
   busy=false;
   if(turn===generation()){
    if(failure){warn(failure.message);sending(false)}else open(id);
    return;
   }
   // The page was cleared meanwhile: do not navigate; say what happened and re-check session and history.
   notice(failure?'Your question could not be confirmed. Check run history before retrying.':'Your question was submitted. It appears in run history.');
   sending(false);
   if(!hidden())refresh();
  },
 };
}
