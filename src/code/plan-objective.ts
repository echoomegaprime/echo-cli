import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { redact } from './workspace.js';
import { record } from './tools/util.js';

// Fixed FORGE planner. Input is a bounded JSON record on stdin, never shell text.
// Use a separate snapshot for this proposal. No queue/merge/answer API is used.
export const objectiveProgram = String.raw`
import json, os, sys, tempfile, subprocess, pathlib, signal, uuid
base=pathlib.Path("/mnt/forge_nvme2t/finisher-code")
sys.path.insert(0,str(base/"intake"))
import planner
p=next(x for x in planner.settings() if x["id"]=="build-tracker")
if p["github"]!="echoomegaprime/build-tracker": raise SystemExit(2)
request=json.loads(sys.stdin.buffer.read(8192))
if request["id"]!="build-tracker-canonical-master": raise SystemExit(2)
os.umask(0o077)
# The POSIX process group and the remote timeout both stop us with SIGTERM.
# Defer signals over allocation so every created directory has a cleanup path.
stops={signal.SIGTERM,signal.SIGHUP}
def cancel(signum, frame):
    raise SystemExit(128+signum)
for sig in stops: signal.signal(sig,cancel)
previous=signal.pthread_sigmask(signal.SIG_BLOCK,stops)
planner.READ=pathlib.Path(tempfile.mkdtemp(prefix="echo-review-",dir=base/"tmp"))
place=planner.READ/p["id"]
try:
    signal.pthread_sigmask(signal.SIG_SETMASK,previous)
    result=planner.objective(p,"Read-only assessment of the named Build Tracker objective. No execution or permission implied. "+json.dumps(request))
finally:
    # A repeated stop must not interrupt cleanup. Never recursively discard a
    # dirty snapshot, even if only ignored files were added. Preserve it for review.
    signal.pthread_sigmask(signal.SIG_BLOCK,stops)
    if (place/".git").is_file():
        dirty=subprocess.check_output(["git","-C",str(place),"status","--porcelain","--ignored","--untracked-files=all"],timeout=3)
        if dirty: raise RuntimeError("Snapshot changed, retained for review")
        subprocess.run(["git","-C",p["repository"],"worktree","remove",str(place)],check=True,stdout=subprocess.DEVNULL,timeout=4)
    planner.READ.rmdir()
    signal.pthread_sigmask(signal.SIG_SETMASK,previous)
artifact=planner.OUT/("echo-code-"+uuid.uuid4().hex+".json")
with artifact.open("x") as out: json.dump(result,out)
d=result["decision"]
print(json.dumps({"id":artifact.stem,"base":result["base"],"verdict":d["verdict"],"summary":(d.get("owner_question") or d.get("title") or d.get("reason") or "")[:500]}))
`;
export function proposalSummary(output:string){
  const value=record(JSON.parse(output));
  if(typeof value.id!=='string'||!/^echo-code-[a-f0-9]{32}$/.test(value.id)||
     typeof value.base!=='string'||!/^[a-f0-9]{40}$/.test(value.base)||
     typeof value.verdict!=='string'||!['finish_pr','build','done','needs_person','not_code'].includes(value.verdict)||
     typeof value.summary!=='string') throw new Error('No verified Finisher proposal.');
  return {id:value.id,base:value.base,verdict:value.verdict,
    summary:redact(stripVTControlCharacters(value.summary)).replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,500)};
}
export type Proposal=ReturnType<typeof proposalSummary>;
export async function planObjective(id:string,gate:string,objective:string,signal:AbortSignal):Promise<Proposal|undefined>{
  if(id!=='build-tracker-canonical-master'||!/^[A-Za-z0-9_-]{1,120}$/.test(gate)||!objective||
    objective.length>600||redact(objective)!==objective||signal.aborted)return;
  const input=JSON.stringify({id,gate,objective});
  const win=process.platform==='win32',home=homedir(),system=process.env.SystemRoot||'C:\\Windows';
  const file=win?join(system,'System32','OpenSSH','ssh.exe'):'/usr/bin/python3';
  // OpenSSH joins remote arguments with spaces. Only fixed, quoted code is put in that string.
  const args=win?['-T','-a','-x','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
    '-o','ClearAllForwardings=yes','-o','ConnectTimeout=6','forge',
    "/usr/bin/timeout --kill-after=8s 340s /usr/bin/python3 -I -B -c '"+objectiveProgram.replaceAll("'","'\\''")+"'"]:['-I','-B','-c',objectiveProgram];
  const env:NodeJS.ProcessEnv=win?{SystemRoot:system,ProgramData:process.env.ProgramData,PATH:join(system,'System32'),USERPROFILE:home}:
    {HOME:home,PATH:join(home,'.local','bin')+':/usr/local/bin:/usr/bin:/bin',LANG:'C.UTF-8'};
  return new Promise(resolve=>{
    const child=spawn(file,args,{cwd:home,env,shell:false,detached:!win,windowsHide:true,stdio:['pipe','pipe','ignore']});
    let output='',done=false;
    const settle=(proposal?:Proposal)=>{
      if(done)return;
      done=true;
      clearTimeout(timer);signal.removeEventListener('abort',stop);
      resolve(proposal);
    };
    const stop=()=>{
      if(done)return;
      if(child.pid&&child.exitCode===null&&child.signalCode===null){
        try{if(win)child.kill();else process.kill(-child.pid,'SIGTERM');}catch{ /* already gone */ }
      }
      child.stdout.destroy();child.stdin.destroy();child.unref();settle();
    };
    const timer=setTimeout(stop,360000);
    signal.addEventListener('abort',stop,{once:true});
    child.once('error',stop);child.stdin.once('error',stop);child.stdout.once('error',stop);
    child.stdout.setEncoding('utf8').on('data',s=>{output+=s;if(output.length>10000)stop();});
    child.once('close',code=>{
      if(code!==0)return settle();
      try{settle(proposalSummary(output));}catch{settle();}
    });
    if(signal.aborted)stop();else child.stdin.end(input);
  });
}
