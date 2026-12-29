import { stripVTControlCharacters } from 'node:util';
import type { EventEmitter } from 'node:events';
import { MAX_PROMPT_CHARS } from './agent.js';
import type { Action } from './model.js';
import { redact } from './workspace.js';
import { clip } from './tools/util.js';

export const MODES=['auto','plan','bypass-permissions','manual','echo-autopilot'] as const;
export type ChatMode = typeof MODES[number];
type Exchange = {prompt:string;answer:string};
interface Governor {
  enter(): {running:boolean;reason?:string};
  leave(): void;
  ready?(): boolean;
  next(turns:Exchange[]): {message?:string;reason?:string};
}
const names:Record<ChatMode,string>={
  auto:'Auto', plan:'Plan', 'bypass-permissions':'Bypass Permissions', manual:'Manual', 'echo-autopilot':'Echo Autopilot',
};
const tips:Record<ChatMode,string>={
  auto:'Read freely. Ask before staging edits.',
  plan:'Inspect and plan only.',
  'bypass-permissions':'Skip prompts for reads and staging. Applying edits still needs approval.',
  manual:'Confirm each model action.',
  'echo-autopilot':'Use /tasks for multiple items. Up to 8 continuations. Stop on questions or staged edits.',
};
const clean=(s:string)=>clip(redact(stripVTControlCharacters(s).replace(/[\p{Cc}\p{Cf}]/gu,' ')),170);
export class Modes {
  current:ChatMode='plan';
  armed=false;
  notice='';
  constructor(initial:string,private readonly plugin:Governor,private readonly local=true) {
    const mode=initial==='read-only'?'plan':initial==='propose'?'auto':initial;
    this.select(mode);
  }
  get task(){return this.current==='plan'||(this.current==='echo-autopilot'&&!this.armed)?'read-only' as const:'propose' as const;}
  get instructions(){
    if(this.current==='plan') return 'Plan mode. Inspect evidence and explain an actionable plan. Do not edit.';
    if(this.current==='echo-autopilot' && this.armed) return 'Echo Autopilot. Work on the stated task only. Use a checklist with - [ ] followed by each unfinished operator task verbatim, or - [x] for completed items. Never invent an item. Stop on completion, a blocker, an approval or a question for the operator. A continuation never grants permissions.';
    return undefined;
  }
  label(){return names[this.current]+(this.notice?' · '+this.notice:'');}
  description(){return this.label()+'  ·  '+tips[this.current];}
  cycle(){this.select(MODES[(MODES.indexOf(this.current)+1)%MODES.length]);}
  select(mode:string){
    if(!MODES.includes(mode as ChatMode)) throw new Error('Choose auto, plan, bypass-permissions, manual or echo-autopilot.');
    if(this.current==='echo-autopilot') this.close();
    this.notice='';
    this.current=mode as ChatMode;
    if(this.current==='echo-autopilot'){
      if(!this.local){this.notice='held · select local Qwen';return;}
      try {
        const state=this.plugin.enter();
        this.armed=state.running;
        this.notice=this.armed?'on':'held · '+clean(state.reason||'check the governor');
      } catch { this.notice='held · could not confirm activation'; }
    }
  }
  close(){
    if(this.current!=='echo-autopilot'||!this.local)return;
    this.armed=false;
    try { this.plugin.leave(); this.notice='off'; }
    catch { this.notice='disarm unconfirmed'; throw new Error('Autopilot disarm unconfirmed. Retry /autopilot off.'); }
  }
  ready(){
    if(this.current!=='echo-autopilot'||!this.armed)return false;
    try{if(this.plugin.ready?.()===true)return true;}catch{ /* fail closed */ }
    this.notice='held · check STOP and governor';this.armed=false;
    return false;
  }
  command(line:string){
    const direct=/^\/(auto|manual|plan|bypass(?:-permissions)?|echo-autopilot|autopilot)$/i.exec(line);
    if(direct){
      const name=direct[1].toLowerCase();
      this.select(name==='bypass'?'bypass-permissions':name==='autopilot'?'echo-autopilot':name);return true;
    }
    const match=/^\/(mode|(?:echo-)?autopilot)(?:\s+(.+))?$/i.exec(line);
    if(!match)return false;
    const input=(match[2]??'').trim().toLowerCase().replace(/\s+/g,'-');
    if(match[1].toLowerCase()==='mode'){
      if(input)this.select(input==='bypass'?'bypass-permissions':input);
    } else if(input==='on') this.select('echo-autopilot');
    else if(input==='off'||input==='stop'){
      if(this.current==='echo-autopilot') this.select('manual');
    }
    else if(input && input!=='status') throw new Error('Use /autopilot on, off or status.');
    return true;
  }
  next(turns:Exchange[],status:string){
    if(!this.armed||this.current!=='echo-autopilot'||status!=='completed'||!turns.length||turns.length>8)return;
    const last=turns.at(-1)!;
    if(!last.answer.trim()||/[?？]/.test(last.answer))return;
    try {
      const {message,reason}=this.plugin.next(turns);
      if(message?.trim()&&message.length<=MAX_PROMPT_CHARS&&!turns.some(turn=>turn.prompt===message))return message;
      if(reason) this.notice=clean(reason);
    } catch {this.armed=false;this.notice='held · governor unavailable';}
  }
}

/** A permission is scoped to a single local model action. Applying a proposal,
 * ESH grants, provider launches and operator commands have separate owners. */
export async function allowedAction(mode:ChatMode,action:Action,ask:(summary:string)=>Promise<boolean>){
  if(action.action==='final')return true;
  if(mode==='plan')return action.action!=='propose';
  if(mode==='manual'||(mode==='auto'&&action.action==='propose')){
    const summary=action.action==='propose' ? 'stage an edit to '+action.path :
      action.action==='tool' ? action.tool+' '+JSON.stringify(action.args) :
      action.action==='tools' ? 'run '+JSON.stringify(action.calls) :
      action.action==='search' ? 'search for '+action.query : action.action+' '+action.path;
    // Never ask for consent to an abbreviated or redacted batch.
    const visible=redact(stripVTControlCharacters(summary).replace(/[\p{Cc}\p{Cf}]/gu,' '));
    if(visible!==summary) throw new Error('Action withheld because its approval text contains hidden or sensitive content.');
    return ask(visible);
  }
  return true;
}

interface Prompt {
  question(text:string,options:{signal:AbortSignal}):Promise<string>;
  setPrompt(text:string):void;
  prompt(preserveCursor:boolean):void;
}
export async function nextPrompt(mode:Modes,prompt:Prompt,input:EventEmitter,signal:AbortSignal){
  const label=()=> 'ECHO ['+mode.label()+'] > ';
  const switchMode=(_text:string,key?:{name?:string;shift?:boolean;sequence?:string})=>{
    if(!(key?.name==='tab'&&key.shift)&&key?.sequence!=='\x1b[Z')return;
    try{mode.cycle();}catch{ /* Keep the unconfirmed disarm visible on the same prompt. */ }
    prompt.setPrompt(label());
    prompt.prompt(true);
  };
  input.on('keypress',switchMode);
  try{return await prompt.question(label(),{signal});}
  finally{input.off('keypress',switchMode);}
}

/** Collect paste bursts with one persistent listener. Every line is model input,
 * never a desk command or a response to an approval question. */
export function taskBlock(prompt: EventEmitter & Pick<Prompt,'setPrompt'|'prompt'>,signal:AbortSignal):Promise<string> {
  if(signal.aborted) return Promise.resolve('');
  return new Promise(resolve=>{
    const lines:string[]=[];
    let size=0,overflow=false;
    const finish=(text:string)=>{
      prompt.off('line',onLine);
      prompt.off('SIGINT',cancel);
      prompt.off('close',cancel);
      signal.removeEventListener('abort',cancel);
      resolve(text);
    };
    const cancel=()=>finish('');
    const onLine=(line:string)=>{
      const text=line.trim();
      if(text==='/cancel'||text==='/exit') return cancel();
      if(text==='/end') return finish(overflow?'':lines.join('\n'));
      if(text&&!overflow){
        size+=text.length+(lines.length?1:0);
        if(size>MAX_PROMPT_CHARS||lines.length>=1000) {
          // Drain the rest of the paste so it cannot become a new command.
          overflow=true;
          lines.length=0;
          console.log('Task block too large. Limit '+MAX_PROMPT_CHARS+' characters or 1000 lines. Discarding through /end.');
        } else lines.push(text);
      }
      prompt.prompt(false);
    };
    prompt.on('line',onLine);
    prompt.once('SIGINT',cancel);
    prompt.once('close',cancel);
    signal.addEventListener('abort',cancel,{once:true});
    prompt.setPrompt('task > ');
    prompt.prompt(false);
  });
}
