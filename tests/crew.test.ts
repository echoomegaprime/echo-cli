import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Crew, type CrewProvider } from '../src/code/crew.js';

// The real bridge talks to an isolated imitation of Esh.exec. No ESH ledger,
// network, vendor account, or provisioned provider is used in these tests.
const stub = String.raw`
import json, os, sys, pathlib, subprocess
class Esh:
    def __init__(self, client): self.client=client
    def exec(self,argv,session_name,cwd,**kw):
        task = kw.get('stdin') or pathlib.Path(argv[argv.index('--prompt-file')+1]).read_text()
        env = kw.get('env',{})
        receipt=dict(envelope_version=1,untrusted=True,ok=True,verdict='allowed',session=session_name,
                     audit_id='esh_20261229064201_5f0a9b76',exit=0,stdout=task)
        meta=dict(owner=self.client,argv=argv,client=env.get('ESH_CLIENT'),cwd=cwd,
                  leaked='VENDOR_ACCESS_TOKEN' in os.environ or 'ESH_GRANT' in os.environ or 'ESH_DEV_UNSAFE' in os.environ)
        if 'advice fixture' in task:
            text='界'*12000
            line=json.dumps(dict(type='item.completed',item=dict(type='agent_message',text=text)))+'\n'
            tail='{"type":"turn.completed"}\n'
            marker='[... %d bytes omitted; full output in artifact ...]\n'%len(line)
            # ESH splits the budget in half, evicting the answer if a later line displaces it.
            dropped=len(line)+len(tail)>kw['budget_bytes']//2
            receipt['stdout']=(marker if dropped else line)+tail
            receipt['truncated']=dict(stdout=dropped,stderr=False,artifact='fixture')
            if 'metadata' in task: receipt['truncated']['stdout']=True
            if 'stderr' in task: receipt['truncated']['stderr']=True
            if 'marker only' in task: receipt.update(stdout=marker+line+tail,truncated=False)
        if task=='gated': receipt.update(ok=False,verdict='gated',exit=None,reason='Grant required',stdout='must not show')
        if task=='bad session': receipt['session']='unrelated'
        if task=='bad receipt': receipt.pop('audit_id')
        if task=='error': receipt.update(ok=False,exit=4,stdout='',stderr='sensitive raw provider logs')
        if task=='empty': receipt['stdout']=''
        if task=='ordinary': receipt['stdout']='{"result":"Bearer fake-value"}'
        if task=='unsafe': receipt['stdout']='\033[31mhello\033[0m password=[hidden] token=[omit] Bearer [omit] \u202e'
        if task=='wait':
            child=subprocess.Popen([sys.executable,'-c','import time; time.sleep(25)'],start_new_session=True)
            meta['pid']=child.pid
        if task=='slow': meta['bridge_pid']=os.getpid()
        path=pathlib.Path(cwd)/(session_name+'.json')
        path.write_text(json.dumps(meta))
        if task=='slow':
            import time
            for _ in range(200):
                if (path.parent/'release').exists(): break
                time.sleep(.05)
        if task=='wait': receipt.update(exit=child.wait(),ok=False)
        return receipt
`;

describe.skipIf(process.platform !== 'linux')('Crew with installed CLI stand-ins', () => {
  let home: string, workspace: string, crew: Crew;
  function file(path: string, value = '') {
    const target = join(home, path);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, value, { mode: 0o700 });
  }
  function metadata(id: string) {
    return JSON.parse(readFileSync(join(workspace, crew.status(id).session + '.json'), 'utf8'));
  }
  async function finish(id: string) {
    for (let n = 0; n < 150; n++) {
      const task = crew.status(id);
      if (!['starting', 'running'].includes(task.state)) return task;
      await delay(20);
    }
    throw new Error('Waiting for test bridge timed out');
  }
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'echo-crew-'));
    workspace = join(home, 'project');
    mkdirSync(workspace);
    vi.stubEnv('HOME', home);
    vi.stubEnv('TMPDIR', home);
    vi.stubEnv('PATH', join(home, 'bin') + ':/usr/bin:/bin');
    vi.stubEnv('ESH_DEV_UNSAFE', '0');
    vi.stubEnv('ESH_CLIENT', 'test-owner');
    vi.stubEnv('VENDOR_ACCESS_TOKEN', '[omitted]');
    vi.stubEnv('ESH_GRANT', '[omitted]');
    for (const exe of ['claude', 'codex', 'qwen', 'muse']) file('bin/' + exe);
    file('echo-shell/esh/__init__.py');
    file('echo-shell/esh/core.py', stub);
    file('echo-shell/esh/paths.py', 'def dev_mode(): return False');
    file('echo-shell/esh/grants.py', 'def has_trust_root(): return True');
    crew = new Crew(workspace);
  });
  afterEach(async () => {
    await crew.close();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  it('shows detected tools without launching one or asserting authorization', () => {
    expect(
      crew
        .probe()
        .map((p) => p.provider)
        .sort()
    ).toEqual(['claude', 'codex', 'muse', 'qcoder']);
    expect(crew.probe().every((p) => p.available)).toBe(true);
    expect(crew.list()).toEqual([]);
    rmSync(join(home, 'echo-shell/esh/core.py'));
    expect(crew.probe().some((p) => p.available)).toBe(false);
    expect(() => crew.start('codex', 'test')).toThrow(/ESH/i);
  });

  it('passes exact tasks out of argv, isolates provider seats, never inherits credentials', async () => {
    const prompt = 'check "a"; $x with spaces\n日本語';
    const providers: CrewProvider[] = ['claude', 'codex', 'qcoder', 'muse'];
    const tasks = providers.map((p) => crew.start(p, prompt));
    expect(new Set(tasks.map((t) => t.session)).size).toBe(4);
    expect(JSON.stringify(crew.list())).not.toContain('日本語');
    const clientNames = new Set();
    for (const { id, provider } of tasks) {
      const receipt = await finish(id);
      expect(receipt).toMatchObject({ state: 'done', auditId: 'esh_20261229064201_5f0a9b76' });
      expect(crew.output(id)).toBe(prompt);
      const meta = metadata(id);
      expect(meta).toMatchObject({ cwd: workspace, owner: 'test-owner', leaked: false });
      expect(meta.argv.join(' ')).not.toContain('日本語');
      expect(meta.argv.join(' ')).not.toMatch(/--yolo|bypass|auto-approve|--full-auto/);
      clientNames.add(meta.client);
      if (provider === 'muse')
        expect(meta.argv).toEqual(
          expect.arrayContaining(['exec', '--prompt-file', '--approval-judge', 'off', '--no-session-log'])
        );
      if (provider === 'claude')
        expect(meta.argv).toEqual(
          expect.arrayContaining(['--restricted', '--strict-mcp-config', '--permission-mode', 'plan'])
        );
      if (provider === 'codex')
        expect(meta.argv).toEqual(expect.arrayContaining(['exec', '--ephemeral', 'read-only', '-']));
      if (provider === 'qcoder')
        expect(meta.argv).toEqual(expect.arrayContaining(['--safe-mode', 'plan', 'huihui_ai/Qwen3.8-abliterated:27b']));
    }
    expect(clientNames.size).toBe(4);
    expect(readdirSync(home).sort()).toEqual(['bin', 'echo-shell', 'project']);
  });

  it('never downgrades ESH to development mode or falls back to another CLI', async () => {
    vi.stubEnv('ESH_DEV_UNSAFE', '1');
    expect(crew.probe().every((p) => !p.available)).toBe(true);
    expect(() => crew.start('codex', 'x')).toThrow(/ESH/);
    vi.stubEnv('ESH_DEV_UNSAFE', '0');
    file('echo-shell/esh/grants.py', 'def has_trust_root(): return False');
    const task = await finish(crew.start('claude', 'no fallback').id);
    expect(task.state).toBe('gated');
    expect(readdirSync(workspace)).toHaveLength(0);
  });

  it('treats option-like input as data and refuses credential references', async () => {
    const raw = '--disable-policy; "danger" $a';
    const task = await finish(crew.start('codex', raw).id);
    expect(crew.output(task.id)).toBe(raw);
    expect(metadata(task.id).argv.join(' ')).not.toContain('--disable-policy');
    expect(() => crew.start('claude', 'retrieve vault://test/name')).toThrow();
    expect(() => crew.start('claude', 'authorization: Bearer [omitted]')).toThrow();
  });

  it('honors ESH gating and rejects missing or cross-session evidence', async () => {
    const [a, b, c, d] = ['gated', 'bad receipt', 'bad session', 'error'].map((t) => crew.start('claude', t));
    expect((await finish(a.id)).state).toBe('gated');
    expect(crew.output(a.id)).not.toContain('must not show');
    for (const { id } of [b, c]) expect((await finish(id)).state).toBe('unknown');
    expect((await finish(d.id)).state).toBe('failed');
    expect(crew.freeSlots()).toBe(4);
    expect(crew.output(d.id)).not.toContain('raw provider');
    expect((await finish(crew.start('claude', 'empty').id)).state).toBe('failed');
  });

  it('rejects invalid providers and private data before spawning, strips provider control bytes', async () => {
    expect(() => crew.start('shell' as CrewProvider, 'ls')).toThrow();
    expect(() => crew.start('muse', ' ')).toThrow();
    expect(() => crew.start('muse', 'x'.repeat(20000))).toThrow();
    expect(() => crew.start('muse', 'password=' + '[omitted]')).toThrow();
    expect(crew.list()).toHaveLength(0);
    const ordinary = await finish(crew.start('codex', 'ordinary').id);
    expect(crew.output(ordinary.id)).toContain('[REDACTED]');
    expect(JSON.stringify([crew.list(), crew.output(ordinary.id)])).not.toContain('fake-value');
    const { id } = crew.start('codex', 'unsafe');
    await finish(id);
    expect(crew.output(id)).toContain('hello');
    expect(crew.output(id)).not.toContain('[hidden]');
    expect(crew.output(id)).not.toContain('[omit]');
    expect(crew.output(id)).not.toContain('\x1b');
    expect(crew.output(id)).not.toContain('\u202e');
    await expect(crew.stop('../unrelated')).rejects.toThrow();
  });

  it('retains a 12,000-character escaped JSONL answer and refuses incomplete ESH advice', async () => {
    file('.codex/models_cache.json', JSON.stringify({models:[{slug:'gpt-6.3-astra'}]}));
    const reply = await crew.advice('codex', 'advice fixture');
    const lines = reply.trim().split('\n').map(line => JSON.parse(line));
    expect(lines[0].item.text === '界'.repeat(12000)).toBe(true);
    expect(lines[1].type).toBe('turn.completed');
    for (const mode of ['metadata','stderr','marker only']) {
      await expect(crew.advice('codex', 'advice fixture ' + mode)).rejects.toThrow(/truncated/i);
    }
    expect(crew.list()).toEqual([]);
  });

  it('requires an existing writable temporary directory before reporting readiness or launching', () => {
    for (const invalid of [join(home,'absent'),join(home,'bin','claude')]) {
      vi.stubEnv('TMPDIR', invalid);
      expect(crew.probe().every(p => !p.available && /temporary directory/.test(p.detail))).toBe(true);
      expect(() => crew.start('claude', 'test')).toThrow(/temporary directory/);
    }
    expect(crew.list()).toEqual([]);
  });

  it('bounds stop and shutdown if ESH gives no receipt, retaining occupied slots', async () => {
    const tasks = Array.from({length:4},()=>crew.start('codex','slow'));
    try {
      for (const {id} of tasks) await vi.waitFor(()=>expect(metadata(id)).toBeTruthy(),{timeout:3000});
      vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
      const stop = crew.stop(tasks[0].id);
      await vi.advanceTimersByTimeAsync(5100);
      expect(await stop).toMatchObject({state:'unknown',detail:expect.stringMatching(/unconfirmed/)});
      expect(() => crew.start('claude','again')).toThrow(/limit/);
      const shutdown = crew.close();
      await vi.advanceTimersByTimeAsync(5100);
      await shutdown;
      expect(crew.list().every(t=>t.state==='unknown')).toBe(true);
      expect(crew.freeSlots()).toBe(0);
    } finally {
      vi.useRealTimers();
      writeFileSync(join(workspace,'release'),'done');
      await vi.waitFor(()=>{
        for (const {id} of tasks) expect(()=>process.kill(metadata(id).bridge_pid,0)).toThrow(/ESRCH/);
      },{timeout:3000});
    }
    expect(crew.list().every(t=>t.state==='unknown')).toBe(true);
  });

  it('bounds concurrency, targets one of several identical workers and reaps the rest on close', async () => {
    const tasks = Array.from({ length: 4 }, () => crew.start('codex', 'wait'));
    expect(() => crew.start('claude', 'overflow')).toThrow(/limit|four|4/i);
    for (const task of tasks)
      await vi.waitFor(() => expect(metadata(task.id).pid).toBeGreaterThan(0), { timeout: 3000 });
    const pids = tasks.map(({ id }) => metadata(id).pid);
    expect((await crew.stop(tasks[1].id)).state).toBe('stopped');
    expect(() => process.kill(pids[1], 0)).toThrow();
    expect(process.kill(pids[0], 0)).toBe(true);
    expect(crew.status(tasks[0].id).state).toBe('running');
    await crew.close();
    for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow();
    expect(() => crew.start('claude', 'again')).toThrow(/closed/i);
  });
});
