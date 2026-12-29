import stringWidth from 'string-width';
import { stripVTControlCharacters } from 'node:util';
import { basename } from 'node:path';
import type { Modes } from './modes.js';
import { redact } from './workspace.js';

const entries = [
  ['help','Show keyboard shortcuts'], ['desk','List local commands'], ['mode','Choose a permission mode'],
  ['auto','Switch to Auto'], ['plan','Inspect only'], ['manual','Confirm each action'], ['bypass','Skip local staging prompts only'],
  ['work','Coordinate Build Tracker plans'], ['claude','Give Claude Code a task'],
  ['codex','Give Codex a task'], ['qcoder','Give QCoder a task'], ['muse','Give Muse a task'],
  ['tasks','Paste a checklist'], ['crew','Manage coding agents'], ['builders','Set Finisher capacity'],
  ['finisher','Inspect and manage orders'], ['tracker','Look up plans and gates'], ['nexus','Show fleet status'],
  ['sdk','Search available capabilities'], ['details','Inspect the last result'], ['autopilot','Enable Echo Autopilot'],
  ['adviserswarm','Ask Swarm Brain with confirmation'], ['adviseastra','Ask Astra 6.3'], ['advisefable','Ask Fable 5.2'],
  ['certforge','Check certification evidence'], ['hephaestion','Inspect build queues'], ['github','Show repository evidence'],
  ['ecf','Recall continuity records'], ['memory','Search memory'], ['crystal','Search Crystal Memory'],
  ['knowledge','Search knowledge'], ['brain','Read Brain status'], ['swarm','Read Swarm status'],
  ['maximalist','Inspect Maximalist'], ['clear','Clear the display only'], ['exit','Close Echo Code'],
];
export const shortcuts = [
  'Shift+Tab  switch mode     /  commands       ↑ ↓  history',
  'Ctrl+O     show details    Tab  complete      Esc  dismiss',
  'Ctrl+S     stash draft     Ctrl+U  clear      Ctrl+C  stop',
  'Alt+Enter  new line        Ctrl+D  exit       /tasks  paste a list',
];
export const suggestions = (text:string) => /^\/[a-z]*$/i.test(text)
  ? entries.filter(([name])=>('/'+name).startsWith(text.toLowerCase())) : [];

const split = new Intl.Segmenter(undefined,{granularity:'grapheme'});
const clean = (s:string) => redact(stripVTControlCharacters(s).replace(/[\p{Cc}\p{Cf}]/gu,' '));
function crop(s:string,max:number) {
  if (max<1) return '';
  if (stringWidth(s)<=max) return s;
  let row='',n=0;
  for (const {segment:g} of split.segment(s)) {
    n+=stringWidth(g);
    if (n>=max) break;
    row+=g;
  }
  return row+'…';
}
export const paint=(enabled:boolean,code:string,text:string)=>enabled?'\x1b['+code+'m'+text+'\x1b[0m':text;
export function banner(model:string,root:string,columns:number,color:boolean) {
  const width=Math.max(1,columns-2);
  const label=model.includes('Qwen3.8-abliterated:27b') ? 'Qwen 3.8 · 27B' : clean(model);
  const folder=crop(clean(basename(root)||root),width-6);
  return [
    paint(color,'1;36',crop('  ◈  Echo Code',width)) + (width>=36?paint(color,'2','   /desk · /help'):''),
    paint(color,'36',crop('  │  '+label,width)),
    paint(color,'2','  ╰  '+folder),
  ].join('\n');
}
export function wrapped(s:string,at:number,width:number) {
  const lines=[''];
  let col=0, row=0, x=0;
  for (const {segment:g,index} of split.segment(s)) {
    const n=stringWidth(g);
    if(g!=='\n' && col+n>width) {lines.push('');col=0;}
    if (index<=at) {row=lines.length-1;x=col;}
    if (g==='\n') {lines.push('');col=0;}
    else {lines[lines.length-1]+=g;col+=n;}
    if(index+g.length<=at) {row=lines.length-1;x=col;}
  }
  return {lines,row,x};
}
export interface ViewState {
  text:string; at:number; hint:string; selected:number; menu:boolean;
  details?:string; offset:number; help:boolean; stash:boolean;
}
export function frame(s:ViewState,mode:Modes,columns:number,rows:number,color:boolean) {
  const width=Math.max(5,columns-2);
  const ink=(c:string,line:string)=>paint(color,c,crop(line,width));
  const rule=ink('2','─'.repeat(width));
  const maxLines=Math.max(1,Math.min(7,rows-5));
  const draft=redact(s.text)===s.text?s.text:s.text.replace(/[^\n]/g,'•');
  const {lines,row,x}=wrapped(draft,s.at,width-3);
  const top=Math.max(0,row-maxLines+1);
  const content=lines.slice(top,top+maxLines).map((line,i)=>
    ink('1;36',i+top===0?'❯ ':'  ')+line);
  const cursor=1+row-top;
  const screen=[rule,...content,rule];
  const room=Math.max(0,rows-screen.length-2);
  const choices=s.menu?suggestions(s.text):[];
  if (s.details!==undefined && room>0) {
    const data=s.details.replace(/\t/g,'  ').split('\n').flatMap(line=>wrapped(line,0,width-2).lines);
    const count=Math.min(14,room);
    s.offset=Math.max(0,Math.min(s.offset,data.length-count));
    screen.push(...data.slice(s.offset,s.offset+count).map(l=>ink('2','  '+l)));
  } else if (s.help) {
    screen.push(...shortcuts.slice(0,room).map(l=>ink('2','  '+l)));
  } else if (choices.length && room) {
    const count=Math.min(6,room);
    const first=Math.max(0,s.selected-count+1);
    screen.push(...choices.slice(first,first+count).map(([cmd,help],i)=>{
      const on=s.selected===first+i;
      return ink(on?'1;36':'2',(on?'❯ /':'  /')+cmd.padEnd(16)+help);
    }));
  }
  const label=mode.label();
  const tint=mode.current==='bypass-permissions'?'1;31':mode.current==='manual'?'94':mode.armed?'1;35':'36';
  const right=s.hint||(s.details!==undefined?'↑ ↓ scroll · Ctrl+O close':s.help?'Esc close':
    choices.length?'↑ ↓ choose · Tab complete':s.stash?'Ctrl+S restore draft':'? shortcuts');
  const left='  '+label+(width>=50?'  (shift+tab to cycle)':'');
  const gap=width-stringWidth(left)-stringWidth(right);
  screen.push(ink(tint,left)+(gap>0?' '.repeat(gap)+ink('2',right):''));
  return {screen,cursor,x:x+2};
}
