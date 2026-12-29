import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';
import { redact } from './workspace.js';

type Turn = {prompt:string; answer:string};
type Decision = {message?:string; reason?:string};
const unavailable = 'Echo Autopilot 2.1.0 or its governed store is unavailable.';
const windows = process.platform === 'win32';

// The engine reads Claude-style transcript files. Serialize the real turns and preserve the
// governor's synthetic delivery stamp so only the initial prompt is counted as human input.
const bridge = String.raw`
import json, pathlib, re, sys, tempfile
p=json.load(sys.stdin.buffer)
sys.path.insert(0,p["plugin"])
from engine.governed_state import GovernedStore
from engine.governor import ContinuationGovernor, _Pool
from engine.gates import detect_commander_ask
from engine.turn_context import build_turn_context

class SessionGovernor(ContinuationGovernor):
    # Narrow candidate collection BEFORE the engine records any offers, spend or deliveries.
    # An assistant may track a verbatim operator task but cannot nominate a new objective.
    def _collect(self, cid, st, ctx, host, cwd, dry_run):
        pool=_Pool()
        for tier in (self._tier_tasks, self._tier_next_moves):
            candidates=[c for c in tier(ctx) if c.source in ("task:in_progress","task:pending","next-moves")
                        and c.ref in allowed]
            self._filter(cid,st,candidates,pool,dry_run)
            if pool.eligible:
                break
        return pool

def status():
    return store.status(cid,cwd=cwd)

def decide():
    lines=[]
    for index,t in enumerate(turns):
        for role,text in (("user",t["prompt"]),("assistant",t["answer"])):
            lines.append(json.dumps({"type":role,"uuid":p["humanId"] if index==0 and role=="user" else "", "message":{"role":role,
                "content":[{"type":"text","text":text}]}},ensure_ascii=False))
    data="\n".join(lines).encode("utf-8")
    if len(data)>400000:
        return {"reason":"Transcript too large to verify."}
    if detect_commander_ask(turns[-1]["answer"]):
        return {"reason":"Assistant asks the operator. Waiting for input."}
    gov=SessionGovernor(store,scanner_enabled=False,esh_reader=lambda *_: [],
                         llm_endpoint="",git_inspector=lambda *_: {})
    with tempfile.TemporaryDirectory(dir=p["stateDir"]) as tmp:
        path=pathlib.Path(tmp)/"turn.jsonl"
        path.write_bytes(data)
        ctx=build_turn_context(path,host_hint="claude-code")
        if ctx.human_inputs != [turns[0]["prompt"].strip()] or ctx.turn_opener != (
            "human" if len(turns)==1 else "synthetic"
        ):
            return {"reason":"Operator request could not be verified."}
        d=gov.decide(cid,host="claude-code",transcript_path=path,cwd=cwd,
                     continuation_active=len(turns)>1)
    if d.should_continue and d.candidate and d.candidate.ref in allowed and status()["armed"]:
        return {"message":d.message}
    return {"reason":d.stop_reason or "No verified action in this request."}

store=GovernedStore()
cid,cwd,op=p["cid"],p["cwd"],p["op"]
if op=="ready":
    s=status()
    result={"running":bool(s["armed"] and not s["kill_switch"] and s["global_mode"]!="off")}
elif op=="leave":
    store.disarm(cid)
    result={"disarmed":not status()["session_armed"]}
elif op=="enter":
    s=status()
    if s["kill_switch"] or s["global_mode"]=="off":
        result={"reason":"Echo Autopilot is stopped by STOP or global off."}
    else:
        store.arm(cid,host="echo-code",max_turns=8,auto_drain=False,mode="auto_send")
        result={"running":status()["armed"]}
else:
    turns=p["turns"]
    allowed={re.sub(r"^\s*(?:[-*] |\d+[.)] )?(?:\[ \] )?", "", x).strip().rstrip(".")
             for x in turns[0]["prompt"].splitlines()}
    result=decide()
print(json.dumps(result))
`;

export class Autopilot {
  private active = false;
  private needsDisarm = false;
  private pending?: string;
  private history = '';
  // Bind one real submission to its continuation chain, even if the same words are typed again.
  private humanId = '';
  private readonly cid: string;

  constructor(private workspaceRoot: string, sessionId: string, private stateDir: string) {
    this.cid = 'echo-code:' + sessionId + ':' + randomUUID();
  }

  private invoke(op: 'enter'|'leave'|'next'|'ready', turns?: Turn[]) {
    const cwd = realpathSync(this.workspaceRoot);
    const outside = (path:string) => {
      try {
        const rel = relative(cwd,realpathSync(path));
        return isAbsolute(rel) || /^\.\.[/\\]/.test(rel);
      } catch { return false; }
    };
    const plugin = realpathSync(join(homedir(), windows ? '.qwen/extensions' : 'echo-universal/plugins', 'echo-autopilot'));
    const python = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
      .map(dir => join(dir, windows ? 'python.exe':'python3')).find(file => outside(file) && statSync(file).isFile());
    if (!python || !outside(plugin) || !outside(join(plugin,'engine')) || !outside(join(plugin,'engine','governor.py')) ||
      !readFileSync(join(plugin,'README.md'),'utf8').includes('echo-autopilot (v2.1.0, governed)')) throw Error(unavailable);
    const env:NodeJS.ProcessEnv = {};
    for (const key of ['HOME','USERPROFILE','LOCALAPPDATA','SystemRoot','XDG_STATE_HOME',
      'ECHO_AUTOPILOT_STATE','ECHO_AUTOPILOT_LEGACY_STOP','ECHO_AUTOPILOT_DAILY_BUDGET']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    const stateDir=resolve(this.stateDir);
    if (op==='next') mkdirSync(stateDir,{recursive:true,mode:0o700});
    const result=spawnSync(python,['-I','-B','-S','-c',bridge],{
      input:JSON.stringify({op,plugin,cid:this.cid,cwd,stateDir,turns,humanId:this.humanId}), encoding:'utf8',
      cwd:plugin,env,windowsHide:true,timeout:4000,maxBuffer:32768,killSignal:'SIGKILL',
    });
    if (op==='enter' && result.pid>0) this.needsDisarm=true;
    if (result.status!==0) throw Error(unavailable);
    return JSON.parse(result.stdout) as Decision & {running?:boolean; disarmed?:boolean};
  }

  enter(): {running:boolean; reason?:string} {
    if (this.active) return {running:true};
    try {
      const result=this.invoke('enter');
      if (result.running===true) {
        this.active=true;
        return {running:true};
      }
      if (result.reason) {
        this.needsDisarm=false; // the STOP check ran before arming
        return {running:false, reason:result.reason};
      }
    } catch { /* a timed-out child may have armed its session */ }
    if (this.needsDisarm) this.leave();
    return {running:false,reason:unavailable};
  }

  ready(){ return this.active && this.invoke('ready').running===true; }

  leave():void {
    this.active=false;
    if (!this.needsDisarm) return;
    if (!this.invoke('leave').disarmed) throw Error('Echo Autopilot disarm could not be confirmed.');
    this.needsDisarm=false;
    this.pending=undefined;
    this.history='';
  }

  next(turns:Turn[]):Decision {
    if (!this.active) return {reason:'Echo Autopilot is off.'};
    if (!turns.length || turns.length>8 || turns.some(t=>[t.prompt,t.answer].some(s=>
      !s.trim() || s.length>100000 || redact(s)!==s || /[\p{Cf}\p{Cc}]/u.test(s.replace(/[\r\n\t]/g,'')) || /\bbearer\s+\S+|vault:\/\//i.test(s))) ||
      Buffer.byteLength(JSON.stringify(turns))>380000 ||
      (turns.length>1 && (!this.pending || turns.at(-1)?.prompt!==this.pending ||
        JSON.stringify(turns.slice(0,-1))!==this.history))) {
      return {reason:'Cannot verify this continuation against the current operator request.'};
    }
    if (turns.length===1) this.humanId=randomUUID();
    this.pending=undefined;
    try {
      const {message,reason}=this.invoke('next',turns);
      if (message?.startsWith('[AUTOPILOT CONTINUATION ') && message.length<=8192 && redact(message)===message) {
        this.pending=message;
        this.history=JSON.stringify(turns);
        return {message};
      }
      if (reason) return {reason:redact(reason).slice(0,500)};
    } catch { /* never echo raw engine output */ }
    return {reason:unavailable};
  }
}
