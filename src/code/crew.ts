import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { childEnv } from './providers.js';
import { redact } from './workspace.js';

const PROVIDERS = ['claude', 'codex', 'qcoder', 'muse'] as const;
export type CrewProvider = (typeof PROVIDERS)[number];
export interface CrewTask {
  id: string;
  provider: CrewProvider;
  session: string;
  startedAt: number;
  state: 'starting' | 'running' | 'done' | 'failed' | 'gated' | 'stopped' | 'unknown';
  detail: string;
  auditId?: string;
}
interface Job {
  task: CrewTask;
  output: string;
  cancel: () => void;
  done: Promise<void>;
  waitingForExit?: boolean;
}
const active = (job: Job) => job.waitingForExit || ['starting', 'running'].includes(job.task.state);
const windows = process.platform === 'win32';
const model = 'huihui_ai/Qwen3.8-abliterated:27b';
const MAX_TASKS = 4;
const STOP_GRACE_MS = 5000;
const windowsTemp = 'E:\\ECHO_RUNTIME\\quench\\temp';
const unavailableTemp = 'Crew temporary directory is missing or not writable.';

function tempReady() {
  const dir = windows ? windowsTemp : process.env.TMPDIR;
  if (dir === undefined) return true;
  try {
    if (!isAbsolute(dir) || !statSync(dir).isDirectory()) return false;
    accessSync(dir, constants.W_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function installed(path: string, executable = true) {
  try {
    if (executable) accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Resolve native executables only. Never choose a checkout's shim or a .cmd launcher. */
function programs(root: string) {
  const paths = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute);
  const outside = (path: string) => {
    try {
      const rel = relative(root, realpathSync(path));
      return isAbsolute(rel) || /^\.\.[/\\]/.test(rel);
    } catch {
      return false;
    }
  };
  const trusted = paths.filter(outside);
  const home = homedir();
  const local = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  const find = (name: string, extra: string[] = []) =>
    [...trusted.map((dir) => join(dir, name + (windows ? '.exe' : ''))), ...extra].find(
      (path) => installed(path) && outside(path)
    );
  const npm = [...trusted, join(process.env.APPDATA || join(home, 'AppData', 'Roaming'), 'npm')];
  const cli = npm.map((dir) => join(dir, 'node_modules', '@qwen-code', 'qwen-code', 'cli-entry.js'));
  cli.push(join(home, '.local', 'lib', 'qwen-code', 'lib', 'cli.js'));
  const qwen = cli.find((path) => installed(path, false) && outside(path));
  const museDir = join(local, 'Programs', 'muse');
  const muse: string[] = [];
  if (windows) {
    try {
      const version = readFileSync(join(museDir, '.muse-version'), 'utf8').trim();
      if (/^[\d.]+-R[\d.]+$/.test(version)) muse.push(join(museDir, 'muse-bin-' + version + '.exe'));
    } catch {
      /* The native executable may be on PATH instead. */
    }
  }
  const esh = windows ? 'D:\\ECHO_OMEGA_PRIME\\02_REPOS\\echoomegaprime\\echo-shell' : join(home, 'echo-shell');
  const python = find(windows ? 'python' : 'python3');
  const core = join(esh, 'esh', 'core.py');
  const gateway =
    process.env.ESH_DEV_UNSAFE !== '1' && python && installed(core, false) && outside(core)
      ? { python, esh }
      : undefined;
  const binaries: Record<CrewProvider, string[]> = {
    claude: [
      find(
        'claude',
        windows ? npm.map((dir) => join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')) : []
      ) || '',
    ],
    codex: [
      find(
        'codex',
        windows
          ? [
              join(home, '.codex', '.sandbox-bin', 'codex.exe'),
              join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
            ]
          : []
      ) || '',
    ],
    qcoder: qwen ? [process.execPath, qwen] : [find('qwen') || ''],
    muse: [find('muse', muse) || ''],
  };
  return { gateway, binaries, path: trusted.join(delimiter) };
}

// Use only the 27B model's installed FORGE endpoint. No vendor key is read or
// forwarded. Ollama's OpenAI-compatible client expects a nonempty local label.
function qcoderEndpoint(): string {
  if (!windows) return 'http://127.0.0.1:11501/v1';
  try {
    const settings = JSON.parse(readFileSync(join(homedir(), '.qwen', 'echo-esh', 'settings.json'), 'utf8'));
    const entry = settings.modelProviders.openai.find((item: { id: string }) => item.id === model);
    const url = new URL(entry.baseUrl);
    if (
      url.protocol === 'http:' &&
      url.port === '11501' &&
      url.pathname === '/v1' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      /^(127\.0\.0\.1|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+)$/.test(url.hostname)
    )
      return url.href;
  } catch {
    /* Never use a cloud default for a missing or invalid FORGE profile. */
  }
  throw new Error('QCoder needs a local FORGE 27B profile.');
}

export const ADVISER_MODELS = { codex: 'gpt-6.3-astra', claude: 'claude-fable-5-2' } as const;
type Adviser = keyof typeof ADVISER_MODELS;
export class AdviceUnavailable extends Error {}

/** A CLI's presence does not imply it can serve this exact requested version.
 * Read only the local model catalogs, without refreshing them or opening auth files. */
function listed(provider: Adviser): boolean {
  const model = ADVISER_MODELS[provider];
  const codex = provider === 'codex';
  const dir = codex ? join(homedir(), '.codex') : join(homedir(), '.claude', 'cache', 'model-catalog');
  try {
    const files = codex ? ['models_cache.json'] :
      readdirSync(dir).filter(name => name.endsWith('.json')).slice(0, 64);
    return files.some(name => {
      try {
        const file = join(dir, name);
        const stat = lstatSync(file);
        if (!stat.isFile() || stat.size > 4194304) return false;
        const catalog = JSON.parse(readFileSync(file, 'utf8'));
        const rows = codex ? catalog.models : catalog.catalog?.config?.models;
        return Array.isArray(rows) && rows.some(row => (codex ? row?.slug : row?.id) === model);
      } catch { return false; }
    });
  } catch { return false; }
}

function adviserFlags(provider: Adviser): string[] {
  const model = ADVISER_MODELS[provider];
  return provider === 'claude' ? [
    '-p', '--model', model, '--output-format', 'json', '--restricted', '--safe-mode',
    '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
    '--permission-prompts', 'none', '--tools', '',
  ] : [
    'exec', '--model', model, '--json', '--ephemeral', '--ignore-user-config',
    '--skip-git-repo-check', '--sandbox', 'read-only', '--color', 'never',
    '--disable', 'shell_tool', '--disable', 'multi_agent', '--disable', 'plugins',
    '--disable', 'enable_mcp_apps', '-c', 'web_search="disabled"', '-',
  ];
}

function flags(provider: CrewProvider, id: string): string[] {
  switch (provider) {
    case 'claude':
      return [
        '-p',
        '--restricted',
        '--safe-mode',
        '--no-session-persistence',
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--permission-mode',
        'plan',
        '--permission-prompts',
        'none',
        '--tools',
        'Read,Grep,Glob',
      ];
    case 'codex':
      return ['exec', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only', '--color', 'never', '-'];
    case 'qcoder':
      return [
        '--safe-mode',
        '--approval-mode',
        'plan',
        '--session-id',
        id,
        '--auth-type',
        'openai',
        '--model',
        model,
        '--openai-base-url',
        qcoderEndpoint(),
        '-p',
        'Read the task from stdin and reply with a plan only.',
      ];
    case 'muse':
      return [
        'exec',
        '--preset',
        'empty',
        '--approval-mode',
        'untrusted',
        '--approval-judge',
        'off',
        '--disable-web-tools',
        '--disable-reminders',
        '--no-session-log',
        '--session-id',
        id,
        '--max-model-steps',
        '8',
      ];
  }
}

// ESH's CLI supports argv but omits stdin. Use its installed Python API so
// task text never becomes a command, a command-line argument or a ledger field.
// Keep stdin open after the request. EOF cancels a single seat even on parent
// death. ESH starts its own process group on Linux and a Job Object on Windows.
const BRIDGE = String.raw`
import json, os, pathlib, signal, sys, tempfile, threading
root, name, seat, provider, mode, *argv = sys.argv[1:]
sys.path.insert(0,root)
from esh import paths, grants
from esh.core import Esh
if paths.dev_mode() or not grants.has_trust_root():
    raise SystemExit(41)
if os.name=='nt':
    try: import psutil
    except ImportError: raise SystemExit(42)
    parent=psutil.Process()
else:
    children=pathlib.Path('/proc/self/task/%d/children'%os.getpid())
    if not children.exists(): raise SystemExit(42)
stop=threading.Event()
terminated=threading.Event()
done=threading.Event()
def monitor():
    os.read(0,1)
    stop.set()
    while not done.is_set():
        try:
            if os.name=='nt':
                for child in parent.children():
                    try:
                        if child.name().lower()==os.path.basename(argv[0]).lower():
                            child.kill()  # ESH closes its job, reaping any descendants
                            terminated.set()
                    except psutil.Error: pass
            else:
                for pid in map(int,children.read_text().split()):
                    if os.getpgid(pid)==pid:
                        os.killpg(pid,signal.SIGKILL)
                        terminated.set()
        except OSError:
            pass
        done.wait(.05)
task=json.loads(sys.stdin.buffer.readline())
threading.Thread(target=monitor,daemon=True).start()
owner=os.environ.get('ESH_CLIENT') or 'echo-code'
grant=os.environ.pop('ESH_GRANT',None)
env={'ESH_CLIENT':seat,'ESH_SESSION':name}
try:
    with tempfile.TemporaryDirectory(prefix='echo-crew-',dir=os.environ.get('TMPDIR')) as folder:
        if provider=='qcoder':
            env.update(OPENAI_API_KEY='ollama',QWEN_RUNTIME_DIR=folder)
        if provider=='muse':
            path=pathlib.Path(folder)/'prompt.txt'
            path.write_bytes(task.encode('utf8'))
            argv.extend(['--prompt-file',str(path)])
            task=None
        if stop.is_set(): raise SystemExit(43)
        run_dir=folder if mode=='advice' else os.getcwd()
        # ESH divides output into a head and a rolling tail. Each half needs
        # space for 12,000 JSON-escaped characters plus the completion event.
        budget=320*1024 if mode=='advice' else 16384
        result=Esh(owner).exec(argv,session_name=name,cwd=run_dir,stdin=task,env=env,
                               grant=grant,timeout=240,budget_bytes=budget)
finally:
    done.set()
print(json.dumps({'receipt':result,'cancelled':terminated.is_set()}))
`;

function display(text: string) {
  return redact(stripVTControlCharacters(text))
    .replace(/\b(?:token\s*[:=]\s*|bearer\s+)\S+/gi, '[REDACTED]')
    .replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' || c === '\t' ? c : ''))
    .trim()
    .slice(0, 32000);
}
// Only the requesting advice turn owns its wire reply. It never enters the
// task output map, status snapshots or diagnostic text.
interface AdviceTurn { provider: Adviser; reply: string }
function receipt(job: Job, data: string, advice?: AdviceTurn) {
  const { receipt: r, cancelled } = JSON.parse(data);
  if (
    r?.envelope_version !== 1 ||
    r.session !== job.task.session ||
    r.untrusted !== true ||
    r.dev_mode ||
    typeof r.audit_id !== 'string' ||
    !/^esh_[\d]{14}_[a-f\d]{8}$/.test(r.audit_id)
  )
    throw new Error();
  const task = job.task;
  task.auditId = r.audit_id;
  if (r.verdict === 'gated' || r.verdict === 'denied') {
    task.state = 'gated';
    task.detail = r.verdict === 'gated' ? 'ESH requires a grant for this provider.' : 'ESH denied this request.';
  } else if (r.verdict !== 'allowed') throw new Error();
  else if (advice && (r.truncated === true || r.truncated?.stdout || r.truncated?.stderr ||
      [r.stdout, r.stderr].some(stream => typeof stream === 'string' &&
        /^\[\.\.\. \d+ bytes omitted(?:; full output in artifact)? \.\.\.\]\r?$/m.test(stream)))) {
    task.state = 'failed';
    task.detail = 'ESH truncated the adviser output. Check the ESH ledger before retrying.';
  }
  else if (r.ok === true && r.exit === 0 && !r.timed_out && typeof r.stdout === 'string' &&
           (advice ? r.stdout.trim() : display(r.stdout))) {
    if (advice) advice.reply = r.stdout;
    else job.output = display(r.stdout);
    task.state = 'done';
    task.detail = 'Provider returned output. Review as untrusted text.';
  } else if (cancelled && r.exit !== 0) {
    task.state = 'stopped';
    task.detail = 'Local process stopped. Remote work may continue.';
  } else {
    task.state = 'failed';
    task.detail = r.timed_out ? 'ESH timed out.' : 'No successful answer. Check the ESH audit and provider sign-in.';
  }
}

/** Explicit terminal actions only. The model cannot dispatch a crew task. */
export class Crew {
  private readonly jobs = new Map<string, Job>();
  private readonly root: string;
  private closed = false;
  constructor(workspaceRoot: string) {
    this.root = realpathSync(workspaceRoot);
  }
  probe() {
    const { gateway, binaries } = programs(this.root);
    const ready = tempReady();
    return PROVIDERS.map((provider) => {
      let detail = !gateway
        ? 'ESH with Python unavailable or unsafe mode enabled.'
        : !binaries[provider]?.[0]
          ? 'Provider CLI not found.'
          : ready ? '' : unavailableTemp;
      if (provider === 'qcoder' && !detail)
        try {
          qcoderEndpoint();
        } catch {
          detail = 'Missing local FORGE 27B profile.';
        }
      return { provider, available: !detail, detail: detail || 'Installed. Authorization and sign-in untested.' };
    });
  }

  start(provider: CrewProvider, task: string): CrewTask {
    return this.launch(provider, task);
  }

  /** Operator advice shares the crew limit, containment, cancellation and ledger.
   * The model and flags come from this module only. Drop the raw reply after delivery. */
  async advice(provider: Adviser, question: string, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) throw new AdviceUnavailable('Advice cancelled before submission.');
    if ((provider !== 'codex' && provider !== 'claude') || !listed(provider))
      throw new AdviceUnavailable('The exact adviser model is missing from the installed CLI catalog.');
    const turn: AdviceTurn = { provider, reply: '' };
    const task = this.launch(provider, question, turn);
    const job = this.lookup(task.id);
    signal?.addEventListener('abort', job.cancel, { once: true });
    if (signal?.aborted) job.cancel();
    try {
      await job.done;
      if (signal?.aborted) throw new AdviceUnavailable('Advice interrupted. Check the ESH ledger before retrying.');
      if (job.task.state !== 'done') throw new AdviceUnavailable(job.task.detail);
      return turn.reply;
    } finally {
      turn.reply = '';
      signal?.removeEventListener('abort', job.cancel);
      if (!job.waitingForExit) this.jobs.delete(task.id);
    }
  }

  private launch(provider: CrewProvider, task: string, advice?: AdviceTurn): CrewTask {
    const adviser = advice?.provider;
    if (this.closed) throw new Error('Crew is closed.');
    if (!PROVIDERS.includes(provider)) throw new Error('Choose claude, codex, qcoder or muse.');
    if (
      typeof task !== 'string' ||
      !task.trim() ||
      task.length > 8000 ||
      task.includes('\0') ||
      redact(task) !== task ||
      /vault:\/\/|\$\{vault[.:]|\bbearer\s+\S+|\b(?:token|passphrase)\s*[:=]\s*\S+/i.test(task)
    )
      throw new Error('Use a nonempty task up to 8,000 characters without credentials.');
    if (this.freeSlots() === 0) throw new Error('Crew limit is four active tasks.');
    const { gateway, binaries, path } = programs(this.root);
    if (!gateway) throw new Error('Trusted ESH and Python required. Unsafe development mode is unsupported.');
    const cli = binaries[provider];
    if (!cli?.[0]) throw new Error(provider + ' CLI unavailable.');
    if (!tempReady()) throw new AdviceUnavailable(unavailableTemp);
    const uuid = randomUUID(),
      id = provider + '-' + uuid.slice(0, 12),
      session = 'crew-' + provider + '-' + uuid;
    const seat = provider + '-' + uuid;
    const env = childEnv();
    delete env.Path;
    env.PATH = path;
    for (const key of ['ESH_HOME', 'ESH_TRUST_DIR', 'ESH_CLIENT', 'ESH_GRANT'])
      if (process.env[key]) env[key] = process.env[key];
    if (windows) {
      if(process.env.ProgramData)env.ProgramData=process.env.ProgramData;
      env.TEMP = env.TMP = env.TMPDIR = windowsTemp;
    }
    const child = spawn(
      gateway.python,
      ['-I', '-B', '-c', BRIDGE, gateway.esh, session, seat, provider, adviser ? 'advice' : 'task',
       ...cli, ...(adviser ? adviserFlags(adviser) : flags(provider, uuid))],
      { cwd: this.root, env, shell: false, detached: !windows, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
    );
    const snapshot: CrewTask = {
      id,
      provider,
      session,
      startedAt: Date.now(),
      state: 'starting',
      detail: 'Requesting ESH admission.',
    };
    const job: Job = { task: snapshot, output: '', cancel: () => child.stdin.end(), done: Promise.resolve() };
    job.done = new Promise<void>((resolve) => {
      let data = '',
        overflow = false;
      let grace: NodeJS.Timeout | undefined;
      job.cancel = () => {
        if (grace || !active(job)) return;
        child.stdin.end();
        grace = setTimeout(() => {
          // ESH owns a separate process group or job. Let its EOF monitor keep
          // reaping descendants. A forced bridge kill could strand a provider.
          // Do not free its slot or trust a late answer until the child exits.
          job.waitingForExit = true;
          snapshot.state = 'unknown';
          snapshot.detail = 'Stop unconfirmed. ESH may still be running. Check the ledger before retrying.';
          data = '';
          child.stdin.destroy();
          child.stdout.destroy();
          child.unref();
          resolve();
        }, STOP_GRACE_MS);
      };
      const timer = setTimeout(job.cancel, 250000);
      timer.unref();
      child.once('spawn', () => {
        snapshot.state = 'running';
        snapshot.detail = 'ESH request in progress. Provider execution unconfirmed.';
      });
      child.stdin.on('error', () => {
        /* read the process result */
      });
      child.on('error', () => {
        /* close also fires for spawn failures */
      });
      child.stdout.setEncoding('utf8').on('data', (part: string) => {
        if (data.length + part.length > 512000) {
          overflow = true;
          job.cancel();
        } else if (!overflow) data += part;
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        clearTimeout(grace);
        if (job.waitingForExit) {
          job.waitingForExit = false;
          if (advice) this.jobs.delete(id);
          return;
        }
        if (code === 41) {
          snapshot.state = 'gated';
          snapshot.detail = 'A trusted ESH installation is required.';
        } else if (code === 42) {
          snapshot.state = 'failed';
          snapshot.detail = 'Process containment unavailable.';
        } else if (code === 43) {
          snapshot.state = 'stopped';
          snapshot.detail = 'Cancelled before execution.';
        } else {
          try {
            if (code !== 0 || overflow) throw new Error();
            receipt(job, data, advice);
          } catch {
            snapshot.state = 'unknown';
            snapshot.detail = 'No valid ESH receipt. Check the ledger before retrying.';
          }
        }
        data = '';
        resolve();
      });
    });
    this.jobs.set(id, job);
    if (this.jobs.size > 64)
      for (const [key, old] of this.jobs)
        if (!active(old)) {
          this.jobs.delete(key);
          break;
        }
    child.stdin.write(JSON.stringify(task) + '\n');
    return { ...snapshot };
  }
  private lookup(id: string) {
    const job = this.jobs.get(id);
    if (!job) throw new Error('Unknown crew task in this terminal.');
    return job;
  }
  freeSlots() {
    return Math.max(0, MAX_TASKS - [...this.jobs.values()].filter(active).length);
  }
  list() {
    return [...this.jobs.values()].map((job) => ({ ...job.task }));
  }
  status(id: string) {
    return { ...this.lookup(id).task };
  }
  output(id: string) {
    const job = this.lookup(id);
    return job.output || job.task.detail;
  }
  async stop(id: string) {
    const job = this.lookup(id);
    if (active(job)) job.cancel();
    await job.done;
    return { ...job.task };
  }
  async close() {
    this.closed = true;
    await Promise.all([...this.jobs.keys()].map((id) => this.stop(id)));
  }
}
