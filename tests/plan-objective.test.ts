import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { objectiveProgram, proposalSummary } from '../src/code/plan-objective.js';

// Use a disposable Git repository and a local planner stand-in. No credentials,
// provider, network or real FORGE worktree is involved.
describe.skipIf(process.platform !== 'linux')('FORGE objective snapshot',()=>{
  it.each(['stop','dirty','success'])('handles %s without losing work',mode=>{
    const root=mkdtempSync(join(tmpdir(),'objective-fixture-'));
    const env={HOME:root,PATH:'/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1'};
    const git=(...args:string[])=>execFileSync('git',args,{cwd:root,env,encoding:'utf8'});
    try {
      for(const dir of ['intake','tmp','out'])mkdirSync(join(root,dir));
      git('init','-q');
      git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
        'commit','--allow-empty','-qm','empty fixture');
      writeFileSync(join(root,'intake','planner.py'),String.raw`
import os, pathlib, signal, subprocess
root=pathlib.Path(__file__).parent.parent
OUT=root/"out"
def settings():
    return [{"id":"build-tracker","github":"echoomegaprime/build-tracker","repository":str(root)}]
def objective(project,text):
    place=READ/project["id"]
    subprocess.run(["git","-C",str(root),"worktree","add","-q","--detach",str(place),"HEAD"],check=True)
    if '"objective": "stop"' in text:
        os.kill(os.getpid(),signal.SIGTERM)
    if '"objective": "dirty"' in text:
        (place/"unexpected").write_text("keep me")
    return {"base":"a"*40,"decision":{"verdict":"done"}}
`);
      const program=objectiveProgram.replace('"/mnt/forge_nvme2t/finisher-code"',JSON.stringify(root));
      expect(program).not.toContain('/mnt/forge_nvme2t/finisher-code');
      const result=spawnSync('/usr/bin/python3',['-I','-B','-c',program],{
        cwd:root,env,encoding:'utf8',timeout:5000,
        input:JSON.stringify({id:'build-tracker-canonical-master',gate:'P13',objective:mode}),
      });
      expect(result.status,result.stderr).toBe(mode==='success'?0:mode==='stop'?143:1);
      expect(readdirSync(join(root,'out'))).toHaveLength(mode==='success'?1:0);
      if(mode==='success')expect(proposalSummary(result.stdout).verdict).toBe('done');
      const snapshots=readdirSync(join(root,'tmp'));
      expect(snapshots).toHaveLength(mode==='dirty'?1:0);
      expect(git('worktree','list','--porcelain').match(/^worktree /gm)).toHaveLength(mode==='dirty'?2:1);
      if(mode==='dirty')expect(readFileSync(join(root,'tmp',snapshots[0],'build-tracker','unexpected'),'utf8')).toBe('keep me');
    } finally {
      rmSync(root,{recursive:true,force:true});
    }
  });
});
