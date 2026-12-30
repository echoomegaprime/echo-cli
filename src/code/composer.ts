import { emitKeypressEvents, type Key } from 'node:readline';
import { PassThrough } from 'node:stream';
import { frame, suggestions, paint, type ViewState } from './console-view.js';
import { MAX_PROMPT_CHARS } from './agent.js';
import type { Modes } from './modes.js';
import { redact } from './workspace.js';

export interface Submission { text:string; literal:boolean }
// Keep the provenance of a typed agent prefix through stash and history.
type Draft=Submission & {prefix?:number};
const fresh=():ViewState=>({text:'',at:0,hint:'',selected:0,menu:true,offset:0,help:false,stash:false});
const up=(n:number)=>n>0?'\x1b['+n+'A':'';
const segments=new Intl.Segmenter(undefined,{granularity:'grapheme'});

/** The main composer owns input only between turns. Approval lines and task blocks
 * use a separate readline channel. Never replay queued input to an approval. */
export class Composer {
  readonly secondary=new PassThrough();
  private phase:'busy'|'edit'|'tasks'|'approve'='busy';
  private state=fresh();
  private history:Draft[]=[];
  private prefix=0;
  private askingTask=false;
  private index=0;
  private draft?:Draft;
  private stash?:Draft;
  private literal=false;
  private paste?:string;
  private pasteTarget?:string;
  private pasteCancelledAt?:number;
  private approvalDone=false;
  private overflow=false;
  private lastCtrl=0;
  private lastEsc=0;
  private resolve?:(value:Submission)=>void;
  private redraw?:NodeJS.Immediate;
  private y=0;
  private details?:()=>string|undefined;
  private wasRaw:boolean;
  private closed=false;
  private busy?:NodeJS.Timeout;
  private busyDrawn=false;

  constructor(private mode:Modes,private color:boolean,private cancel:()=>void,
    private input=process.stdin,private output=process.stdout){
    this.wasRaw=!!input.isRaw;
    emitKeypressEvents(input);
    input.setRawMode(true);
    input.on('keypress',this.onKey);
    input.once('end',this.onEnd);
    output.on('resize',this.schedule);
    output.write('\x1b[?2004h');
    input.resume();
  }
  private onEnd=()=>this.close();
  close(){
    if(this.closed)return;
    this.closed=true;
    this.idle();
    this.complete({text:'/exit',literal:false},false);
    this.input.off('keypress',this.onKey);
    this.input.off('end',this.onEnd);
    this.output.off('resize',this.schedule);
    this.output.write('\x1b[?2004l\x1b[?25h\x1b[0m');
    this.input.setRawMode(this.wasRaw);
    this.input.pause();
    this.secondary.end();
  }
  working(){
    this.idle();
    const start=Date.now();
    const draw=()=>{
      const secs=Math.floor((Date.now()-start)/1000);
      this.output.write('\r\x1b[2K'+paint(this.color,'36','✦ Working')+' · '+secs+'s · Esc to stop');
      this.busyDrawn=true;
    };
    this.busy=setInterval(draw,1000);
    this.busy.unref();
  }
  idle(){
    clearInterval(this.busy);
    if(this.busyDrawn)this.output.write('\r\x1b[2K');
    this.busyDrawn=false;
  }
  async secondaryInput<T>(kind:'tasks'|'approve',read:()=>Promise<T>){
    this.idle();
    this.phase=kind;
    this.approvalDone=false;
    // Clear both sides of readline's cursor before each task block or approval.
    // Escape may have cancelled /tasks in the middle of an unfinished line.
    this.secondary.write('\x01\x0b');
    try{return await read();}
    finally{this.phase='busy';}
  }
  async readAgentTask(provider:string,signal:AbortSignal):Promise<string>{
    if(signal.aborted||this.closed)return '';
    this.idle();
    this.output.write(paint(this.color,'94',provider+' task (Enter submits, empty cancels)')+'\r\n');
    this.askingTask=true;
    const reply=this.read(()=>undefined);
    const abort=()=>this.complete({text:'',literal:true},false);
    signal.addEventListener('abort',abort,{once:true});
    try{
      const value=await reply;
      return signal.aborted||this.closed?'':value.text;
    }finally{signal.removeEventListener('abort',abort);}
  }
  read(details:()=>string|undefined){
    if(this.closed)return Promise.resolve({text:'/exit',literal:false});
    this.phase='edit';this.overflow=false;this.lastCtrl=0;this.lastEsc=0;
    this.state=fresh();
    this.state.stash=!this.askingTask&&!!this.stash;
    this.state.menu=!this.askingTask;
    this.literal=this.askingTask;
    this.prefix=0;
    this.pasteTarget=undefined;
    this.draft=undefined;
    this.details=details;
    this.index=this.history.length;
    return new Promise<Submission>(resolve=>{this.resolve=resolve;this.draw();});
  }
  private schedule=()=>{
    if(!this.redraw && this.phase==='edit')this.redraw=setImmediate(()=>{this.redraw=undefined;this.draw();});
  };
  private draw(){
    if(this.phase!=='edit')return;
    const {screen,cursor,x}=frame(this.state,this.mode,this.output.columns||80,this.output.rows||24,this.color);
    this.output.write('\x1b[?25l\r'+up(this.y)+'\x1b[J'+screen.join('\r\n')+'\r'+
      up(screen.length-1-cursor)+'\x1b['+x+'C\x1b[?25h');
    this.y=cursor;
  }
  private complete(value:Draft,show=true){
    if(!this.resolve)return;
    clearImmediate(this.redraw);
    this.redraw=undefined;
    const resolve=this.resolve;
    this.resolve=undefined;
    this.phase='busy';
    this.output.write('\r'+up(this.y)+'\x1b[J');
    this.y=0;
    if(show && value.text){
      const sanitized=redact(value.text);
      const rows=sanitized.split('\n');
      this.output.write(paint(this.color,'1;36','❯ ')+rows[0].slice(0,240)+
        (rows[0].length>240?'…':'')+(rows.length>1?'  [+'+(rows.length-1)+' lines]':'')+'\r\n');
      const last=this.history.at(-1);
      if (!this.askingTask && sanitized===value.text && (last?.text!==value.text || last?.literal!==value.literal || last?.prefix!==value.prefix)){
        this.history.push(value);
        if(this.history.length>100)this.history.shift();
      }
    }
    this.askingTask=false;
    resolve({text:value.text,literal:value.literal});
  }
  private current():Draft{return {text:this.state.text,literal:this.literal,prefix:this.prefix};}
  // Only a complete typed alias and its typed separator can route pasted data.
  // Any later edit to that prefix permanently makes this draft literal.
  private markArgument(){
    const s=this.state;
    if(!this.literal&&!this.prefix)this.prefix=/^ *\/(?:claude|codex|qcoder|muse)[ \n]/i.exec(s.text.slice(0,s.at))?.[0].length??0;
    if(!this.prefix)this.literal=true;
    s.menu=false;
  }
  private changingAt(at:number){
    if(at<this.prefix){this.prefix=0;this.literal=true;this.state.menu=false;}
  }
  private erase(from:number,to:number){
    const s=this.state;
    this.changingAt(from);
    s.text=s.text.slice(0,from)+s.text.slice(to);
    s.at=from;s.selected=0;
    // Only a completely empty draft loses its paste provenance.
    if(!s.text)this.set({text:'',literal:this.askingTask});
  }
  private set(value:Draft){
    this.prefix=value.prefix??0;
    this.state.text=value.text;
    this.literal=value.literal;
    this.state.at=value.text.length;
    this.state.selected=0;
    this.state.menu=!value.literal;
  }
  private insert(part:string){
    const s=this.state;
    if(s.text.length+part.length>MAX_PROMPT_CHARS){s.hint='Input too long · limit '+MAX_PROMPT_CHARS;this.overflow=true;return;}
    this.changingAt(s.at);
    s.text=s.text.slice(0,s.at)+part+s.text.slice(s.at);
    s.at+=part.length;s.selected=0;s.menu=!this.literal;s.help=false;
  }
  private onKey=(ch:string|undefined,k:Key={})=>{
    const seq=k.sequence||ch||'',name=k.name;
    if(this.paste!==undefined){
      if(k.ctrl&&name==='c'){
        // Ctrl+C can itself be pasted. Ignore the entire suffix until paste-end,
        // even across turns. A second interrupt can still exit a broken terminal.
        if(this.pasteCancelledAt!==undefined && Date.now()-this.pasteCancelledAt<1600){
          this.close();return;
        }
        this.pasteCancelledAt=Date.now();
        this.paste='';this.pasteTarget=undefined;
        if(this.askingTask)this.complete({text:'',literal:true},false);
        else if(this.phase==='edit'){this.state.hint='Paste cancelled · Ctrl+C again to exit';this.schedule();}
        else if(this.phase==='busy')this.cancel();
        else if(this.phase==='tasks'||!this.approvalDone){
          this.approvalDone=true;this.secondary.write('\x03');
        }
        return;
      }
      if(this.pasteCancelledAt!==undefined){
        if(name==='paste-end'){this.paste=undefined;this.pasteCancelledAt=undefined;}
        return;
      }
      if(name!=='paste-end'){
        if(this.paste.length<=MAX_PROMPT_CHARS)this.paste+=seq;
        return;
      }
      const oversize=this.paste.length>MAX_PROMPT_CHARS;
      const pasted=this.paste.replace(/\r\n?/g,'\n').replace(/\t/g,'  ').replace(/[^\P{Cc}\n]|\p{Cf}/gu,'');
      this.paste=undefined;
      if(this.pasteTarget!==this.phase)return;
      if(this.phase==='edit'){
        this.markArgument();this.state.details=undefined;
        if(oversize){this.overflow=true;this.state.hint='Paste too long · Ctrl+U to discard';}else this.insert(pasted);this.schedule();
      }else if(this.phase==='tasks'){
        if(!oversize&&!/(^|\n)\s*\/(?:end|exit|cancel)\s*($|\n)/.test(pasted)&&pasted.length<=MAX_PROMPT_CHARS)
          this.secondary.write(pasted);
        else this.secondary.write('\x03');
      }
      return;
    }
    if(name==='paste-start'){this.pasteTarget=this.phase;this.paste='';return;}
    const ctrl=(n:string)=>k.ctrl && name===n;
    if(this.phase!=='edit'){
      if(this.phase==='busy'){
        if(ctrl('c')||name==='escape')this.cancel();
      }else if(this.phase==='tasks'){
        if(name==='escape')this.secondary.write('\x03');
        else if(!k.meta)this.secondary.write(seq);
      }else if(!this.approvalDone){
        // A synchronous burst can arrive before question() settles. Never let
        // its tail prefill another confirmation or an agent task prompt.
        if(name==='escape'||ctrl('c')){this.approvalDone=true;this.secondary.write('\x03');}
        else if(!k.meta && (name==='return'||name==='enter')){
          this.approvalDone=true;this.secondary.write(seq);
        }else if(!k.meta && (ctrl('d')||name==='backspace'||(!!ch&&!k.ctrl)))this.secondary.write(seq);
      }
      return;
    }
    this.schedule();
    const s=this.state;
    if(!ctrl('c'))this.lastCtrl=0;
    s.hint='';
    if(this.askingTask){
      if(ctrl('c')||name==='escape'||(ctrl('d')&&!s.text))return this.complete({text:'',literal:true},false);
      if(ctrl('u')){this.set({text:'',literal:true});this.overflow=false;return;}
      if(ctrl('s')||ctrl('o')||name==='up'||name==='down'||name==='tab')return;
    }
    if(ctrl('c')){
      if(!s.text && Date.now()-this.lastCtrl<1600)return this.complete({text:'/exit',literal:false},false);
      this.lastCtrl=Date.now();this.state=fresh();this.literal=false;this.prefix=0;this.overflow=false;
      this.state.hint='Ctrl+C again to exit';return;
    }
    if(ctrl('d')&&!s.text)return this.complete({text:'/exit',literal:false},false);
    if(ctrl('o')){
      s.details=s.details===undefined?this.details?.():undefined;
      s.help=false;s.offset=0;
      if(s.details===undefined&&!this.details?.())s.hint='No previous result';
      return;
    }
    if(name==='escape'){
      if(s.details!==undefined||s.help||(s.menu && suggestions(s.text).length)){
        s.details=undefined;s.help=false;s.menu=false;
      }else if(Date.now()-this.lastEsc<650){this.set({text:'',literal:false});this.overflow=false;}
      else{this.lastEsc=Date.now();s.hint='Esc again to clear';}
      return;
    }
    if (s.details!==undefined){
      if(name==='up'||name==='pageup')s.offset-=name==='up'?1:10;
      if(name==='down'||name==='pagedown')s.offset+=name==='down'?1:10;
      return;
    }
    if(k.shift && name==='tab'){
      try{this.mode.cycle();}catch{s.hint='Disarm unconfirmed';}
      return;
    }
    if(!this.askingTask&&ch==='?'&&!s.text){s.help=!s.help;return;}
    if(ctrl('s')){
      const old=this.stash;
      this.stash=s.text?this.current():undefined;
      this.set(old??{text:'',literal:false});
      s.stash=!!this.stash;return;
    }
    if(ctrl('u')){this.set({text:'',literal:false});this.overflow=false;return;}
    const menu=s.menu?suggestions(s.text):[];
    if(name==='up'||name==='down'){
      const diff=name==='up'?-1:1;
      if(menu.length){s.selected=(s.selected+diff+menu.length)%menu.length;return;}
      if(this.index===this.history.length)this.draft=this.current();
      this.index=Math.max(0,Math.min(this.index+diff,this.history.length));
      this.set(this.history[this.index]??this.draft??{text:'',literal:false});
      s.menu=false;return;
    }
    if(name==='tab'&&menu.length){this.set({text:'/'+menu[s.selected][0]+' ',literal:false});return;}
    if(name==='return'||name==='enter'){
      if(k.meta||s.text.endsWith('\\')){
        if(!k.meta){s.text=s.text.slice(0,-1);s.at=s.text.length;}
        this.insert('\n');this.markArgument();return;
      }
      if(this.overflow){s.hint='Input exceeded limit · Ctrl+U to discard';return;}
      if(menu.length && s.selected>0){this.set({text:'/'+menu[s.selected][0]+' ',literal:false});return;}
      return this.complete(this.current());
    }
    if(ctrl('a')||name==='home')s.at=0;
    else if(ctrl('e')||name==='end')s.at=s.text.length;
    else if(ctrl('k'))this.erase(s.at,s.text.length);
    else if(name==='backspace'||name==='left'){
      const prev=segments.segment(s.text).containing(s.at-1)?.index??0;
      if(name==='backspace')this.erase(prev,s.at);
      else {s.at=prev;s.selected=0;}
    }else if(name==='delete'||name==='right'||ctrl('d')){
      const next=s.at+(segments.segment(s.text).containing(s.at)?.segment.length??0);
      if(name==='right'){s.at=next;s.selected=0;}
      else this.erase(s.at,next);
    }else if(ch&&!k.ctrl&&!k.meta&&!/[\p{Cc}\p{Cf}]/u.test(ch))this.insert(ch);
  };
}
