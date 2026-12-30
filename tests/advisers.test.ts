import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Crew } from '../src/code/crew.js';
import { advise } from '../src/code/advisers.js';

afterEach(() => vi.unstubAllGlobals());

describe('explicit advice commands', () => {
  it('does nothing for other lines, usage, private data and pre-cancelled requests', async () => {
    const crew = { advice: vi.fn() };
    const web = vi.fn();
    vi.stubGlobal('fetch', web);
    for (const line of ['/adviseastrax hello', '/crew list', 'Please /advisefable']) {
      expect(await advise(line, undefined, crew)).toBeUndefined();
    }
    for (const line of ['/adviseastra', '/adviseswarm help', '/advisefable --help', '/adviseastra --model other',
      '/adviseastra ' + 'x'.repeat(8001), '/advisefable vault://private', '/adviseswarm text\u0000']) {
      expect(await advise(line, undefined, crew)).toMatchObject({ok:false});
    }
    expect(await advise('/adviseastra hello', AbortSignal.abort(), crew)).toMatchObject({ok:false});
    expect(crew.advice).not.toHaveBeenCalled();
    expect(web).not.toHaveBeenCalled();
  });

  it('marks clipped adviser text in the answer and receipt without splitting Unicode', async () => {
    const prefix = 'a'.repeat(11999);
    const advice = vi.fn().mockResolvedValue(JSON.stringify({
      is_error:false,result:prefix+'🌕hidden suffix',modelUsage:{'claude-fable-5-2':{outputTokens:3005}},
    }));
    const reply = await advise('/advisefable Check', undefined, {advice});
    expect(reply).toMatchObject({ok:true,truncated:true});
    expect(reply?.output).toBe(prefix+'…[truncated 15 chars]');
  });

  it('requires a bound operator route and never uses a loopback HTTP fallback', async () => {
    const web=vi.fn(), swarm=vi.fn().mockResolvedValue('answer');
    vi.stubGlobal('fetch',web);
    expect(await advise('/ADVISERSWARM review')).toMatchObject({ok:false});
    expect(await advise('/ADVISERSWARM review',AbortSignal.abort(),undefined,swarm)).toMatchObject({ok:false});
    expect(swarm).not.toHaveBeenCalled();
    expect(web).not.toHaveBeenCalled();
  });

  it('uses the SDK adviser at the four-process limit while refusing another provider',async()=>{
    const host={freeSlots:vi.fn().mockReturnValue(0),advice:vi.fn()};
    const swarm=vi.fn().mockResolvedValue('\x1b[31madvice\x1b[0m');
    expect(await advise('/adviserswarm Review safety.',undefined,host,swarm))
      .toMatchObject({ok:true,source:'echo.swarm.ask',output:'advice',untrusted:true});
    expect(swarm).toHaveBeenCalledExactlyOnceWith('Review safety.',undefined);
    expect(await advise('/adviseastra Other?',undefined,host,swarm)).toMatchObject({ok:false,reason:expect.stringMatching(/four active/)});
    expect(host.advice).not.toHaveBeenCalled();
  });

  it('reports the crew limit while a stopped process still occupies its slot', async () => {
    const host = {
      list: vi.fn().mockReturnValue([{state:'unknown'}, ...Array(3).fill({state:'running'})]),
      freeSlots: vi.fn().mockReturnValue(0),
      advice: vi.fn(),
    };
    for (const line of ['/adviseastra Review', '/advisefable Review']) {
      expect(await advise(line, undefined, host)).toMatchObject({ok:false, reason:'Crew limit is four active tasks.'});
    }
    expect(host.advice).not.toHaveBeenCalled();
    expect(host.list).not.toHaveBeenCalled();
  });

  it('requires an explicit matching primary Fable model when helper models emit tokens', async () => {
    const id = 'claude-fable-5-2', helper = 'claude-helper';
    const usage = { [id]: {outputTokens:3}, [helper]: {outputTokens:8} };
    const reply = {is_error:false, result:'Good', modelUsage:usage};
    const advice = vi.fn().mockResolvedValueOnce(JSON.stringify({...reply,model:id}));
    expect(await advise('/advisefable Check', undefined, {advice})).toMatchObject({ok:true,output:'Good',source:id});
    for (const bad of [reply, {...reply,model:helper}, {...reply,model:id,modelUsage:{[helper]:{outputTokens:1}}},
      {...reply,model:helper,modelUsage:{[id]:{outputTokens:1}}}]) {
      advice.mockResolvedValueOnce(JSON.stringify(bad));
      expect(await advise('/advisefable Check', undefined, {advice})).toMatchObject({ok:false});
    }
  });

  it('refuses explicit substitutions, unsuccessful turns and gate failures without a retry',async()=>{
    const advice=vi.fn()
      .mockResolvedValueOnce(JSON.stringify({result:'hidden',modelUsage:{'claude-fable-5-1':{outputTokens:7}}}))
      .mockResolvedValueOnce(JSON.stringify({type:'turn.failed'}))
      .mockRejectedValueOnce(new Error('untrusted internal failure'));
    for(const line of ['/advisefable Should we?', '/adviseastra Should we?', '/adviseastra Another question']) {
      const result=await advise(line,undefined,{advice});
      expect(result).toMatchObject({ok:false});
      expect(JSON.stringify(result)).not.toMatch(/hidden|internal failure/);
    }
    expect(advice).toHaveBeenCalledTimes(3);
  });
});

const stub=String.raw`
import json, os, pathlib
class Esh:
    def __init__(self, client): self.client=client
    def exec(self,argv,session_name,cwd,**kw):
        task=kw['stdin']
        home=pathlib.Path.home()
        (home/'seen').write_text(json.dumps(dict(argv=argv,task=task,cwd=cwd,leaked='VENDOR_CREDENTIAL' in os.environ)))
        text='Rotate Bearer fake-value' if 'compact fixture' in task else 'Advice'
        if 'long fixture' in task: text='A'*10000+' end'
        if '--output-format' in argv:
            output=json.dumps(dict(is_error=False,result=text,modelUsage={'claude-fable-5-2':{'outputTokens':3}}),separators=(',',':'))
        else:
            output='\n'.join(json.dumps(msg,separators=(',',':')) for msg in [dict(type='item.completed',item=dict(type='agent_message',text=text)),dict(type='turn.completed')])
        # ESH keeps whole lines. An oversized first event falls out of the
        # half-budget tail when the final turn.completed event arrives.
        frames=output.splitlines(keepends=True)
        clipped=len(frames)==2 and len(frames[0].encode())>kw['budget_bytes']//2
        if clipped: output=frames[-1]
        if 'malformed fixture' in task: output='broken Bearer fake-value'
        return dict(envelope_version=1,session=session_name,exit=0,ok=True,untrusted=True,
                    audit_id='esh_20261229064201_5f0a9b76',verdict='allowed',stdout=output,truncated=dict(stdout=clipped,stderr=False))
`;

describe.skipIf(process.platform!=='linux')('advice through the ESH fixture, no actual provider',()=>{
  let home:string,workspace:string,crew:Crew;
  const file=(name:string,text='')=>{
    const path=join(home,name);
    mkdirSync(join(path,'..'),{recursive:true});
    writeFileSync(path,text,{mode:0o700});
  };
  beforeEach(()=>{
    home=mkdtempSync(join(tmpdir(),'echo-advice-'));workspace=join(home,'work');mkdirSync(workspace);
    vi.stubEnv('HOME',home); vi.stubEnv('PATH',join(home,'bin')+':/usr/bin:/bin');
    vi.stubEnv('ESH_DEV_UNSAFE','0');vi.stubEnv('TMPDIR',home);vi.stubEnv('VENDOR_CREDENTIAL','[omitted]');
    file('bin/codex');file('bin/claude');
    file('echo-shell/esh/__init__.py');file('echo-shell/esh/paths.py','def dev_mode(): return False');
    file('echo-shell/esh/grants.py','def has_trust_root(): return True');file('echo-shell/esh/core.py',stub);
    file('.codex/models_cache.json',JSON.stringify({models:[{slug:'gpt-6.3-astra'}]}));
    file('.claude/cache/model-catalog/fixture.json',JSON.stringify({catalog:{config:{models:[{id:'claude-fable-5-2'}]}}}));
    crew=new Crew(workspace);
  });
  afterEach(async()=>{
    await crew.close();vi.unstubAllEnvs();rmSync(home,{recursive:true,force:true});
  });

  it.each([['/ADVISEASTRA','gpt-6.3-astra'],['/ADVISEFABLE','claude-fable-5-2']])('pins %s and keeps the question in stdin',async(command,id)=>{
    const question='Review "this $shell; task" --model something_else.';
    const result=await advise(command+' '+question,undefined,crew);
    expect(result).toMatchObject({ok:true,untrusted:true,output:'Advice'});
    expect(String(result?.source)).toContain(id);
    const call=JSON.parse(readFileSync(join(home,'seen'),'utf8'));
    expect(call.argv[call.argv.indexOf('--model')+1]).toBe(id);
    expect(call.task).toContain(question);
    expect(call.argv.join(' ')).not.toContain('something_else');
    expect(call.cwd).not.toBe(workspace);
    expect(call.leaked).toBe(false);
    if(id.startsWith('gpt')) {
      expect(call.argv).toEqual(expect.arrayContaining(['--ephemeral','--ignore-user-config','read-only','shell_tool','--json','-']));
    } else {
      expect(call.argv).toEqual(expect.arrayContaining(['--restricted','--safe-mode','--no-session-persistence','--strict-mcp-config']));
      expect(call.argv[call.argv.indexOf('--tools')+1]).toBe('');
    }
    expect(crew.list()).toEqual([]);
  });

  it.each(['/adviseastra','/advisefable'])('parses compact %s output before redacting the text', async command=>{
    const result=await advise(command+' compact fixture',undefined,crew);
    expect(result).toMatchObject({ok:true,output:'Rotate [REDACTED]',untrusted:true});
    expect(JSON.stringify(result)).not.toContain('fake-value');
    expect(crew.list()).toEqual([]);
    const bad=await advise(command+' malformed fixture',undefined,crew);
    expect(bad).toMatchObject({ok:false});
    expect(JSON.stringify(bad)).not.toContain('fake-value');
    expect(crew.list()).toEqual([]);
  });

  it('keeps the end of a 10 KB Codex answer and its turn.completed event', async () => {
    const result = await advise('/adviseastra long fixture', undefined, crew);
    expect(result?.ok).toBe(true);
    expect(result?.output).toBe('A'.repeat(10000)+' end');
    expect(crew.list()).toEqual([]);
  });

  it('shares crew capacity and removes cancelled adviser jobs',async()=>{
    const controller=new AbortController();
    const pending=Array.from({length:4},()=>advise('/adviseastra Plan a test',controller.signal,crew));
    const five=advise('/advisefable One more?',undefined,crew);
    controller.abort();
    expect(await five).toMatchObject({ok:false,reason:expect.stringMatching(/four active/)});
    for(const response of await Promise.all(pending)) expect(response).toMatchObject({ok:false});
    expect(crew.list()).toHaveLength(0);
  });

  it('blocks an unavailable exact model without dispatch or alias fallback', async()=>{
    file('.codex/models_cache.json',JSON.stringify({models:[{slug:'gpt-6.2-astra'}]}));
    file('.claude/cache/model-catalog/fixture.json',JSON.stringify({catalog:{config:{models:[{id:'claude-fable-5-1'}]}}}));
    for (const line of ['/adviseastra Plan tests','/advisefable Plan tests']) {
      expect(await advise(line,undefined,crew)).toMatchObject({ok:false,reason:expect.stringMatching(/catalog/i)});
    }
    expect(existsSync(join(home,'seen'))).toBe(false);
  });
});
