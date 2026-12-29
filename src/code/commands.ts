import { agentIntent, PlanDirector, workIntent } from './build-plans.js';
import { Composer } from './composer.js';
import { banner, paint, shortcuts } from './console-view.js';
import { MODES, Modes, allowedAction, nextPrompt, taskBlock } from './modes.js';
import { Autopilot } from './autopilot.js';
import { registerPrimeCommands } from '../prime/commands.js';
import { Command, Option } from 'commander';
import { randomUUID } from 'node:crypto';
import { appendAuditEvent, makeEvent } from './events.js';
import type { AuditResult, CodeEvent } from './events.js';
import { createInterface } from 'node:readline';
import { createInterface as createPrompt } from 'node:readline/promises';
import type { Interface as Prompt } from 'node:readline/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SessionStore, previewProposal } from './sessions.js';
import { Workspace } from './workspace.js';
import { LocalModel } from './model.js';
import { DEFAULT_MODELS, MODEL_IDS, ModelRouter, buildModel, localModelMatches, sessionModelName } from './model-factory.js';
import type { ModelId } from './model-factory.js';
import { MAX_PROMPT_CHARS, runTurn } from './agent.js';
import type { TaskMode } from './agent.js';
import { listCheckpoints, prepareCheckpoint, syncCheckpoint } from './continuity.js';
import type { ContinuityInvoker } from './continuity.js';
import { dispatchMcp } from './mcp.js';
import { collectOwnerReadiness, ownerContracts } from './owners.js';
import type { RpcRequest } from './mcp.js';
import { finisherArgs, runFinisher } from './finisher.js';

import { Crew } from './crew.js';
import { EchoServices } from './echo-services.js';
import { GitHubAutonomy } from './github-autonomy.js';
import { TerminalDesk, builderCommand, displayResult, safeResult } from './terminal.js';
import { redactDeep } from './tools/util.js';

interface Options { workPlans?: boolean; forgeSdk?: boolean; echoTools?: boolean; workspace: string; stateDir: string; model: string; endpoint: string; steps: string; session?: string; mode: TaskMode; provider?: ModelId }
/** The one place the CLI builds its Model: qwen = local Ollama (flags as before), claude/gpt/grok = that vendor's own CLI, no fallback. */
async function selectModel(opts: Options, command: Command) {
  const id = opts.provider ?? 'qwen';
  if (id === 'qwen') return { model: new LocalModel(opts.endpoint, opts.model), name: opts.model };
  const config = { ...DEFAULT_MODELS, cli: command.getOptionValueSource('model') === 'cli' ? { [id]: { model: opts.model } } : {} };
  // Argon (Gemini via agy): an explicit --model must be one agy lists right now; unknown ids are refused, never defaulted.
  if (id === 'argon' && config.cli.argon?.model) await new ModelRouter(config).variant('argon', config.cli.argon.model);
  return { model: buildModel(id, config), name: sessionModelName(id, config) };
}
const providerOption = () => new Option('--provider <id>', 'Model provider: qwen (local Ollama) or a subscription CLI; never falls back').choices([...MODEL_IDS]).default('qwen');
function common(command: Command) {
  return command.option('-w, --workspace <path>', 'Workspace directory', process.cwd())
    .option('--state-dir <path>', 'Private local session directory', join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'EchoCode', 'sessions'));
}
function context(opts: Options) {
  const store = new SessionStore(opts.stateDir);
  return { store, workspace: new Workspace(opts.workspace, [store.directory]) };
}
const output = (value: unknown) => console.log(JSON.stringify(value, null, 2));

/** Edit-review lifecycle metadata only; audit failures cannot change an operation's result. */
function audited<T>(store: SessionStore, operation: CodeEvent['operation'], sessionId: string, action: () => T): T {
  const correlationId = randomUUID(), started = performance.now();
  const safeSession = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(sessionId) ? sessionId : undefined;
  let warned = false;
  const record = (event: CodeEvent['event'], status: CodeEvent['status']) => {
    let result: AuditResult;
    try {
      result = appendAuditEvent(store.directory, makeEvent({ event, operation, status,
        sessionId: safeSession, correlationId, durationMs: Math.min(86400000, Math.max(0, performance.now() - started)) }));
    } catch { result = { status: 'blocked', reason: 'write_failed' }; }
    if (result.status === 'blocked' && !warned) {
      warned = true;
      try { process.stderr.write(`ECHO Code audit unavailable: ${result.reason}. Operation result is unchanged.\n`); }
      catch { /* Diagnostic output must not mask the edit result either. */ }
    }
  };
  record('operation_started', 'started');
  let succeeded = false;
  try { const result = action(); succeeded = true; return result; }
  finally { record(succeeded ? 'operation_completed' : 'operation_failed', succeeded ? 'succeeded' : 'failed'); }
}

/** Handles a /finisher line typed in the chat; false means the line is not one. */
async function finisherLine(prompt: Prompt, line: string): Promise<boolean> {
  let shown = '\n';
  const write = (text: string) => { shown = text; process.stdout.write(text); };
  let args: string[] | undefined;
  try { args = finisherArgs(line); }
  catch (error) { write(`${(error as Error).message}\n`); return true; }
  if (!args) return false;
  const abort = new AbortController(), onInterrupt = () => abort.abort();
  // The open prompt turns Ctrl+C into its own event; once Ctrl+D closed it, the signal arrives.
  prompt.on('SIGINT', onInterrupt); process.on('SIGINT', onInterrupt);
  try { await runFinisher(args, { write, signal: abort.signal }); }
  finally { prompt.off('SIGINT', onInterrupt); process.off('SIGINT', onInterrupt); }
  // The next prompt clears the line it is written on, so an unfinished line is ended first.
  if (!shown.endsWith('\n')) write('\n');
  return true;
}

export function registerCodeCommands(code: Command, integrations: { continuityInvoke?: ContinuityInvoker } = {}): void {
  registerPrimeCommands(code);
  code.description('ECHO Code — local inference, source inspection, reviewed edits and resumable sessions');
  code.command('integrations').description('Show existing owner contracts and whether a shared broker is attached')
    .action(async () => output({ architecture: 'ECHO Code client -> existing Omnipresence runtime; Sentinel independent observations',
      contracts: ownerContracts, observations: await collectOwnerReadiness(), automaticRemediation: false,
      note: 'Standalone CLI has no host broker. Shared runtime admission is not established; local sessions are offline preview state.' }));
  common(code.command('run <prompt>').description('Run one bounded turn; read-only unless proposal mode is selected'))
    .option('--model <name>', 'Installed local Ollama model', process.env.ECHO_CODE_MODEL || 'qwen2.5-coder:7b')
    .option('--endpoint <origin>', 'Loopback Ollama origin', 'http://127.0.0.1:11434')
    .option('--steps <count>', 'Maximum model steps (1-30)', '10')
    .addOption(new Option('--mode <mode>', 'Read-only inspection or explicitly enabled edit proposals').choices(['read-only', 'propose']).default('read-only'))
    .option('--session <id>', 'Resume this existing session')
    .addOption(providerOption())
    .action(async (prompt: string, opts: Options, command: Command) => {
      const { store, workspace } = context(opts), { model, name } = await selectModel(opts, command);
      const session = opts.session ? store.get(opts.session) : store.create(workspace.root, name);
      if (session.model !== name) throw new Error('Resume model mismatch; select the original model');
      const abort = new AbortController(); const onInterrupt = () => abort.abort(); process.on('SIGINT', onInterrupt);
      try {
        const result = await runTurn({ workspace, store, sessionId: session.id, model, prompt, mode: opts.mode, maxSteps: Number(opts.steps), signal: abort.signal,
          onEvent: event => process.stderr.write(`[${event.kind}] ${event.detail}\n`),
        });
        output(result); if (!['completed', 'pending_approval'].includes(result.status)) process.exitCode = 2;
      } finally { process.off('SIGINT', onInterrupt); }
    });
  common(code.command('desk [request...]')
    .description('Read ECHO services without model inference. Try desk crew probe or desk tracker plans.'))
    .option('--forge-sdk', 'Use the installed SDK bridge on the trusted FORGE SSH host')
    .action(async (request: string[], opts: Options) => {
      const desk = new TerminalDesk(new Crew(opts.workspace),new EchoServices(undefined,opts.forgeSdk),new GitHubAutonomy(undefined,opts.workspace));
      const abort = new AbortController(), cancel = () => abort.abort();
      process.once('SIGINT',cancel);
      try {
        const line = request.length ? '/'+request.join(' ').replace(/^\//,'') : '/desk';
        const reply = await desk.route(line,abort.signal,true) ?? {ok:false,reason:'Unknown command. Run echo-code desk for help.'};
        output(redactDeep(safeResult(reply)));
        if (!reply.ok) process.exitCode=2;
      } finally { process.off('SIGINT',cancel); await desk.close(); }
    });
  common(code.command('chat')
    .description('Interactive conversation. Use /desk for agents and services, /finisher for orders, /exit to finish.'))
    .option('--forge-sdk', 'Use the installed SDK bridge on the trusted FORGE SSH host')
    .option('--work-plans', 'Open the canonical Build Tracker plan. Ask before dispatching agents.')
    .option('--echo-tools', 'Allow the local Qwen model to request bounded ECHO reads on demand')
    .option('--model <name>', 'Interactive model', process.env.ECHO_CODE_MODEL || 'huihui_ai/Qwen3.8-abliterated:27b')
    .option('--endpoint <origin>', 'Loopback model origin. Other models default to local Ollama.', 'http://127.0.0.1:11501')
    .addOption(new Option('--mode <mode>', 'Initial mode. Shift+Tab cycles at the prompt.').choices(['read-only', 'propose', ...MODES]).default('read-only'))
    .option('--session <id>', 'Resume a session')
    .addOption(providerOption())
    .action(async (opts: Options, command: Command) => {
      if(command.getOptionValueSource('endpoint')==='default'&&opts.model!=='huihui_ai/Qwen3.8-abliterated:27b')
        opts.endpoint='http://127.0.0.1:11434';
      if (opts.echoTools && opts.provider && opts.provider !== 'qwen') throw new Error('--echo-tools requires the local qwen provider');
      if (!process.stdin.isTTY) throw new Error('Interactive chat needs a terminal; use run for scripts');
      const { workspace, store } = context(opts), { model, name } = await selectModel(opts, command);
      const s = opts.session ? store.get(opts.session) : store.create(workspace.root, name);
      if (s.workspace !== workspace.root) throw new Error('Resume workspace/model mismatch. Open the original workspace.');
      if (s.model !== name) throw new Error('Resume workspace/model mismatch. Use the saved model shown by sessions with --model. For older default sessions use --model qwen2.5-coder:7b.');
      const services = new EchoServices(undefined,opts.forgeSdk), crew=new Crew(workspace.root);
      const desk = new TerminalDesk(crew,services,new GitHubAutonomy(undefined,workspace.root));
      const director=new PlanDirector(crew,services);
      const modes = new Modes(opts.mode,new Autopilot(workspace.root,s.id,store.directory),!opts.provider || opts.provider==='qwen');
      const colors = Boolean(process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM!=='dumb');
      const interactive=process.stdout.isTTY && process.env.TERM!=='dumb' && typeof process.stdin.setRawMode==='function';
      const composer:Composer|undefined=interactive?new Composer(modes,colors,()=>{prompt.emit('SIGINT');}):undefined;
      const prompt = createPrompt({ input: composer?.secondary??process.stdin, output: process.stdout,
        ...(composer?{terminal:true,historySize:0}:{}) });
      const lifetime = new AbortController();
      const finish = () => { lifetime.abort(); composer?.close(); prompt.close(); };
      const eof = () => {lifetime.abort();composer?.close();};
      prompt.once('close',eof);
      process.once('SIGHUP',finish);
      process.once('SIGTERM',finish);
      let last: Record<string,unknown> | undefined;
      const welcome=()=>{
        console.log(banner(name,workspace.root,process.stdout.columns||80,colors));
        console.log(paint(colors,'2','Session '+s.id+'  ·  Edits stay staged until separate approval.'));
      };
      if(composer)welcome();
      else {
        console.log('Session '+s.id+'  ·  Shift+Tab or /mode  ·  /desk  ·  /exit');
        console.log('Edits stay staged until separate approval. '+modes.description());
      }
      let initial=opts.workPlans;
      try { while (!lifetime.signal.aborted) {
        const {text:typed,literal}=initial?{text:'work on build plans',literal:false}:composer
          ? await composer.read(()=>last?displayResult(last,false,true):undefined)
          : {text:await nextPrompt(modes,prompt,process.stdin,lifetime.signal),literal:false};
        if(initial){initial=false;console.log('❯ '+typed);}
        const tasks=!literal&&typed.trim().toLowerCase()==='/tasks';
        const block=tasks||literal;
        if(tasks) console.log('Enter or paste one task per line. Type /end to submit or /cancel to discard.');
        const collect=()=>taskBlock(prompt,lifetime.signal);
        const text=tasks ? await (composer?composer.secondaryInput('tasks',collect):collect()) : typed;
        const line = block?text.trim():text.trim().replace(/^\/[a-zA-Z-]+(?=\s|$)/,v=>v.toLowerCase());
        if(literal&&line.startsWith('/')){
          console.log(paint(colors,'94','Pasted command withheld. Type the command directly, or use /tasks to send it as text. Nothing sent.'));
          continue;
        }
        if (!block && line === '/exit') break;
        if (!line) continue;
        if(!block && line==='/help'){console.log(shortcuts.join('\n')+'\n/desk  all commands    /exit  close Echo Code');continue;}
        if(!block && line==='/clear' && composer){process.stdout.write('\x1b[2J\x1b[H');welcome();continue;}
        try {
          if(!block && modes.command(line)){console.log(modes.description());continue;}
        } catch (error) {
          console.log(displayResult({ok:false,reason:error instanceof Error?error.message:'Mode unavailable.'},colors));
          continue;
        }
        if (!block && await finisherLine(prompt, builderCommand(line) ?? line)) continue;
        if (!block && line === '/details') {
          console.log(last ? displayResult(last,colors,true) : 'No previous desk result.');
          continue;
        }
        const turn = new AbortController(), cancel = () => turn.abort();
        const signal = AbortSignal.any([turn.signal,lifetime.signal]);
        prompt.on('SIGINT',cancel); process.on('SIGINT',cancel);
        try {
          const confirm=async (question:string)=>{
            if(prompt.line) {
              prompt.write(null,{ctrl:true,name:'a'});
              prompt.write(null,{ctrl:true,name:'k'});
            }
            const read=()=>prompt.question(paint(colors,'94',question+' [y/N] '),{signal});
            const value=await (composer?composer.secondaryInput('approve',read):read());
            return !signal.aborted && /^(?:y|yes)$/i.test(value.trim());
          };
          const work=(!block||(literal&&!tasks&&!line.startsWith('/')&&!/[\r\n]/.test(text)))?workIntent(line):undefined;
          const agent=block?undefined:agentIntent(line);
          if(work){
            // Work requests come only from the operator, never a model turn, pasted slash command or multiline block.
            const allow=async (message:string)=>{
              const active=modes.current==='echo-autopilot';
              if(!await confirm((active?'':'Enable Echo Autopilot for this session? ')+message))return false;
              if(!active)modes.select('echo-autopilot');
              if(!modes.ready())throw new Error('Echo Autopilot is held or stopped. No agents started.');
              return true;
            };
            last=await director.run(work,{signal,allow,ready:()=>modes.ready(),log:message=>{
              const text=String(safeResult(message));
              console.log(paint(colors,/gated|failed|denied/i.test(text)?'31':'36',text));
            }});
            console.log(displayResult(last,colors));
            continue;
          }
          let commandLine=line;
          if(agent){
            const askTask=()=>prompt.question(paint(colors,'94',agent.provider+' task (empty cancels) ❯ '),{signal});
            const task=agent.task??(await (composer?composer.readAgentTask(agent.provider,signal):askTask())).trim();
            if(!task)continue;
            commandLine='/crew start '+agent.provider+' -- '+task;
          }
          const reply = block ? undefined : await desk.route(commandLine,signal,false,confirm);
          if (reply) {
            last = reply;
            console.log(displayResult(reply,colors));
            continue;
          }
          if(text.length>MAX_PROMPT_CHARS) {
            console.log(displayResult({ok:false,reason:'Prompt exceeds '+MAX_PROMPT_CHARS+' characters. No request sent.'},colors));
            continue;
          }
          const turns: Array<{prompt:string;answer:string}>=[];
          let request:string|undefined=text;
          const ask=async (summary:string)=>{
            const allowed=await confirm('Allow '+summary+'?');
            if(allowed)composer?.working();
            return allowed;
          };
          while(request && !signal.aborted) {
            composer?.working();
            const result = await runTurn({ workspace, store, sessionId:s.id, model, prompt:request, mode:modes.task, signal,
              systemContext:modes.instructions, maxSteps:modes.armed?30:10,
              authorizeAction:action=>allowedAction(modes.current,action,ask),
              ...(opts.echoTools ? {tools:services.forTurn()} : {}) });
            composer?.idle();
            last = result as unknown as Record<string,unknown>;
            const failed=['failed','interrupted'].includes(result.status);
            const content=String(safeResult(result.answer || result.status));
            const color=failed?'31':/[?？]/.test(content)?'94':'';
            console.log((composer?paint(colors,failed?'31':'36','● '):'')+(color?paint(colors,color,content):content));
            if(result.status==='pending_approval'){
              const pending=store.get(s.id).proposals.filter(p=>p.status==='pending'&&/^[a-f0-9-]{8,64}$/i.test(p.id));
              for(const proposal of pending)console.log(paint(colors,'94','Staged  '+proposal.id+'  ·  Session '+s.id));
            }
            if(result.tools?.calls)console.log(paint(colors,'2','  ↳ '+result.tools.calls+' tool call'+
              (result.tools.calls===1?'':'s')+(composer?'  ·  Ctrl+O':'')+'  ·  /details'));
            const unsupported=result.claims?.unverified.length ?? 0;
            if(unsupported) {
              const warning=unsupported+' unverified identifier'+(unsupported===1?'':'s')+'  ·  /details';
              console.log(colors?'\x1b[33m'+warning+'\x1b[0m':warning);
            }
            if(!modes.armed || signal.aborted) break;
            turns.push({prompt:request,answer:result.answer});
            request=modes.next(turns,result.status);
            if(request) console.log('Echo Autopilot  ·  continuation '+turns.length+'/8  ·  Ctrl+C to stop');
          }
        } catch(error) {
          composer?.idle();
          if(!signal.aborted) console.log(displayResult({ok:false,reason:error instanceof Error?error.message:'Turn failed.'},colors));
        } finally { composer?.idle();prompt.off('SIGINT',cancel); process.off('SIGINT',cancel); }
      } } catch (error) {
        if (!lifetime.signal.aborted) throw error;
      } finally {
        prompt.off('close',eof);
        process.off('SIGHUP',finish);
        process.off('SIGTERM',finish);
        finish();
        try { modes.close(); } finally { await desk.close(); }
      }
    });
  const memory = code.command('memory').description('Prepare and verify explicit checkpoints through the existing Fabric owner');
  common(memory.command('prepare <session> <title> <detail>').description('Persist a pending checkpoint locally; no upload or automatic transcript capture'))
    .action((session: string, title: string, detail: string, opts: Options) => {
      const { store, workspace } = context(opts); output(prepareCheckpoint(store, workspace, session, title, detail));
    });
  common(memory.command('status <session>').description('Show durable checkpoint requests and receipt state'))
    .action((session: string, opts: Options) => {
      const { store, workspace } = context(opts); output(listCheckpoints(store, workspace, session));
    });
  common(memory.command('sync <session> <request>').description('Send an explicitly prepared checkpoint using an attached host broker and verify recall'))
    .action(async (session: string, request: string, opts: Options) => {
      const { store, workspace } = context(opts);
      const result = await syncCheckpoint(store, workspace, session, request, integrations.continuityInvoke);
      output(result); if (result.state !== 'verified') process.exitCode = 2;
    });
  common(code.command('doctor').description('Check local model inventory without generating or downloading a model'))
    .option('--model <name>', 'Installed local model', process.env.ECHO_CODE_MODEL || 'qwen2.5-coder:7b')
    .option('--endpoint <origin>', 'Loopback Ollama origin', 'http://127.0.0.1:11434')
    .action(async (opts: Options) => {
      const model = new LocalModel(opts.endpoint, opts.model, 10000), models = await model.models();
      const available = models.some(name => localModelMatches(opts.model, name)); output({ provider: 'local-ollama', selected: opts.model, available, models, modelGenerationTested: false });
      if (!available) process.exitCode = 2;
    });
  common(code.command('sessions').description('List local session summaries')).action((opts: Options) => output(context(opts).store.list()));
  common(code.command('show <session>').description('Review transcript and complete before/after edits'))
    .action((session: string, opts: Options) => {
      const { store, workspace } = context(opts), saved = store.get(session);
      if (saved.workspace !== workspace.root) throw new Error('Session workspace mismatch');
      output(saved);
    });
  common(code.command('review <session> <proposal>').description('Display the complete original, proposed replacement and unified diff'))
    .action((session: string, proposal: string, opts: Options) => {
      const { store, workspace } = context(opts);
      output(audited(store, 'review', session, () => {
        const saved = store.get(session);
        if (saved.workspace !== workspace.root) throw new Error('Session workspace mismatch');
        const selected = saved.proposals.find(p => p.id === proposal);
        if (!selected) throw new Error('Proposal not found');
        return previewProposal(selected);
      }));
    });
  common(code.command('reject <session> <proposal>').description('Reject a pending proposal without changing any source file'))
    .action((session: string, proposal: string, opts: Options) => {
      const { store, workspace } = context(opts);
      output({ session, proposal, ...audited(store, 'reject', session, () => store.reject(session, proposal, workspace)) });
    });
  for (const verb of ['approve', 'revert'] as const) {
    common(code.command(`${verb} <session> <proposal>`).description(verb === 'approve' ? 'Apply one explicitly selected proposal if its original file is unchanged' : 'Restore the original file only if the applied edit is unchanged'))
      .action((session: string, proposal: string, opts: Options) => {
        const { workspace, store } = context(opts);
        audited(store, verb, session, () => store[verb](session, proposal, workspace));
        output({ session, proposal, status: verb === 'approve' ? 'applied' : 'reverted' });
      });
  }
  common(code.command('recover <session>').description('Reconcile an interrupted session using its owner process and exact file hashes'))
    .action((session: string, opts: Options) => { const { workspace, store } = context(opts); output(audited(store, 'recover', session, () => store.recover(session, workspace))); });
  common(code.command('mcp').description('Serve the bounded read-only workspace tools over MCP stdio'))
    .action(async (opts: Options) => {
      const ws = new Workspace(opts.workspace, [opts.stateDir]), state = { initialized: false };
      const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
      for await (const line of lines) {
        if (!line.trim()) continue;
        let result: unknown;
        try {
          if (Buffer.byteLength(line) > 262144) throw new Error('oversized');
          const request = JSON.parse(line) as RpcRequest;
          if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('invalid');
          result = await dispatchMcp(request, ws, state);
        } catch { result = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid or oversized JSON request' } }; }
        if (result !== undefined) process.stdout.write(JSON.stringify(result) + '\n');
      }
    });
}
