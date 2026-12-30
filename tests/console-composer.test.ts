import { afterEach, describe, expect, it, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import { createInterface } from 'node:readline/promises';
import { setImmediate as repaint } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import stringWidth from 'string-width';
import { Composer } from '../src/code/composer.js';
import { Modes, taskBlock } from '../src/code/modes.js';
import { agentIntent, workIntent } from '../src/code/build-plans.js';
import { MAX_PROMPT_CHARS } from '../src/code/agent.js';

const start='\x1b[200~', end='\x1b[201~', shiftTab='\x1b[Z', enter='\r';
const paste=(text:string)=>start+text+end;
const cleanup:Array<()=>void>=[];
afterEach(()=>{
  vi.useRealTimers();
  for (const done of cleanup.splice(0)) done();
});

function terminal() {
  const input=Object.assign(new PassThrough(),{
    isTTY:true, isRaw:false, setRawMode(value:boolean){this.isRaw=value;return this;},
  });
  const output=Object.assign(new PassThrough(),{isTTY:true,columns:92,rows:24});
  let log='';
  output.on('data',chunk=>{log+=chunk.toString('utf8');});
  const cancel=vi.fn(), governor={enter:vi.fn(()=>({running:true})),leave:vi.fn(),next:vi.fn(()=>({}))};
  const mode=new Modes('plan',governor);
  const editor=new Composer(mode,true,cancel,input as unknown as typeof process.stdin,output as unknown as typeof process.stdout);
  const prompt=createInterface({input:editor.secondary,output,terminal:true,historySize:0});
  const close=()=>{editor.close();prompt.close();};
  cleanup.push(close);
  const send=(text:string)=>{input.write(text);};
  const take=()=>{const text=log;log='';return stripVTControlCharacters(text);};
  const read=(details?:string)=>editor.read(()=>details);
  return {input,output,mode,governor,editor,prompt,read,send,take,cancel,close,raw:()=>log};
}

describe('Echo Code terminal, with actual key decoding and approval readline',()=>{
  it('keeps text and insertion point across a full Shift+Tab cycle',async()=>{
    const t=terminal(), reply=t.read();
    t.send('chek\x1b[D');
    for (const expected of ['bypass-permissions','manual','echo-autopilot','auto','plan']) {
      t.send(shiftTab);
      expect(t.mode.current).toBe(expected);
    }
    t.send('c'+enter);
    expect(await reply).toEqual({text:'check',literal:false});
    expect(t.governor.enter).toHaveBeenCalledOnce();
    expect(t.governor.leave).toHaveBeenCalledOnce();
  });

  it.each(['claude','codex','qcoder','muse'])('pastes only the argument of a typed /%s',async provider=>{
    const t=terminal(), reply=t.read();
    const text='/'+provider+' ';
    t.send(text+paste('review\r\n/work')+enter);
    const submission=await reply;
    expect(submission).toEqual({text:text+'review\n/work',literal:false});
    expect(agentIntent(submission.text)).toEqual({provider,task:'review\n/work'});
    const whole=t.read();
    t.send(paste(text+'review')+enter);
    expect(await whole).toEqual({text:text+'review',literal:true});
  });

  it.each(['claude','codex','qcoder','muse'])('takes a multiline paste at the bare /%s task prompt only after Enter',async provider=>{
    const t=terminal(), ctrl=new AbortController();
    let done=false;
    const task=t.editor.readAgentTask(provider,ctrl.signal).then(text=>{done=true;return text;});
    t.send(paste('first\r\n/auto\r\nyes\r'));
    await repaint();
    expect(done).toBe(false);
    expect(t.mode.current).toBe('plan');
    t.send(enter+'yes\r');
    expect(await task).toBe('first\n/auto\nyes\n');
    const approval=t.editor.secondaryInput('approve',()=>t.prompt.question('Approve? '));
    t.send(paste('yes\r')+'n\r');
    expect(await approval).toBe('n');
    const empty=t.read();
    t.send('\x1b[A\r');
    expect(await empty).toEqual({text:'',literal:false});
  });

  it('keeps continued agent requests together but disarms an edited prefix, even from history',async()=>{
    const t=terminal(), first=t.read();
    t.send('/claude first\\\rsecond\r');
    expect(await first).toEqual({text:'/claude first\nsecond',literal:false});
    const continued=t.read();
    t.send('/codex\\\r'+paste('inspect')+enter);
    expect(await continued).toEqual({text:'/codex\ninspect',literal:false});
    const second=t.read();
    t.send('/muse '+paste('/work')+enter);
    expect(await second).toEqual({text:'/muse /work',literal:false});
    const third=t.read();
    t.send('\x1b[A\x01'+'\x1b[3~'.repeat(6)+enter);
    expect(await third).toEqual({text:'/work',literal:true});
    for(const value of ['/cla'+paste('ude do this'),'/work '+paste('status'),'/claude \x01'+paste('/auto ')]){
      const next=t.read();t.send(value+enter);
      expect(await next).toMatchObject({literal:true});
    }
  });

  it('discards cancelled agent drafts and quarantines trailing input through the next prompt',async()=>{
    const t=terminal(), controller=new AbortController();
    const task=t.editor.readAgentTask('codex',controller.signal);
    t.send(start+'discard');
    controller.abort();
    expect(await task).toBe('');
    const next=t.read();
    t.send('/work\r'+end+'fresh\r');
    expect(await next).toEqual({text:'fresh',literal:false});
    const cancel=t.editor.readAgentTask('claude',new AbortController().signal);
    t.send('stop\x03');
    expect(await cancel).toBe('');
  });

  it('keeps pasted agents, Finisher commands and mode changes literal through history recall',async()=>{
    const t=terminal(), pending=t.read();
    t.send(start.slice(0,3));t.send(start.slice(3));
    t.send('/claude Check this\r\n/finisher do nothing\n/auto');
    t.send(end);
    await repaint();
    expect(t.mode.current).toBe('plan');
    t.send(enter);
    const item=await pending;
    expect(item).toEqual({text:'/claude Check this\n/finisher do nothing\n/auto',literal:true});
    const again=t.read();
    t.send('\x1b[A'+enter);
    expect(await again).toEqual(item);
  });

  it.each([
    ['Backspace','/work!', '\x7f','\x7f'.repeat(5)],
    ['Delete','!/work','\x01\x1b[3~','\x1b[3~'.repeat(5)],
    ['Ctrl+K','/work!','\x1b[D\x0b','\x01\x0b'],
  ])('restores typed commands only when %s removes the entire pasted draft',async(_key,text,partial,rest)=>{
    const t=terminal(), first=t.read();
    t.send(paste(text)+partial+enter);
    expect(await first).toEqual({text:'/work',literal:true});
    const second=t.read();
    t.send(paste(text)+partial+rest+'/plan'+enter);
    expect(await second).toEqual({text:'/plan',literal:false});
  });

  it('distinguishes the identical slash text as a typed command and a later literal paste',async()=>{
    const t=terminal();
    const typed=t.read();
    t.send('/work'+enter);
    expect(await typed).toEqual({text:'/work',literal:false});
    const literal=t.read();
    t.send(paste('/work')+enter);
    expect(await literal).toEqual({text:'/work',literal:true});
    const recall=t.read();
    t.send('\x1b[A'+enter);
    expect(await recall).toEqual({text:'/work',literal:true});
  });

  it('never turns typeahead, a paste across phases, or a pasted yes into approval',async()=>{
    const t=terminal(), first=t.read();
    t.send('/work\ryes\r'+start+'yes');
    expect(await first).toMatchObject({text:'/work'});
    t.send('yes\r');
    let answered=false;
    const approval=t.editor.secondaryInput('approve',()=>t.prompt.question('Approve? ')).then(value=>{
      answered=true;
      return value;
    });
    t.send('\r'+end);
    t.send(paste('yes\r'));
    await repaint();
    expect(answered).toBe(false);
    expect(t.prompt.line).toBe('');
    t.send('n\r');
    expect(await approval).toBe('n');
  });

  it('drops the full suffix of one response before the next question',async()=>{
    const t=terminal();
    const ask=()=>t.editor.secondaryInput('approve',()=>t.prompt.question('Approve? '));
    const first=ask();
    t.send('n\ryes');
    expect(await first).toBe('n');
    expect(t.prompt.line).toBe('');
    const next=ask();
    t.send(enter);
    expect(await next).toBe('');
  });

  it('never accepts the remainder of an interrupted paste as a fresh approval',async()=>{
    const t=terminal(), ctrl=new AbortController();
    t.prompt.once('SIGINT',()=>ctrl.abort());
    const first=t.editor.secondaryInput('approve',()=>t.prompt.question('Approve? ',{signal:ctrl.signal}));
    t.send(start+'unused\x03');
    await expect(first).rejects.toMatchObject({name:'AbortError'});
    const next=t.editor.secondaryInput('approve',()=>t.prompt.question('Approve again? '));
    t.send('yes\r'+end+'n\r');
    expect(await next).toBe('n');
  });

  it('exits safely on double Ctrl+C even with a missing bracketed paste terminator',async()=>{
    const t=terminal(), reply=t.read();
    t.send(start+'/work\r\x03ignored\x03');
    expect(await reply).toEqual({text:'/exit',literal:false});
    expect(t.input.isRaw).toBe(false);
  });

  it('clears a partial line after Escape before another /tasks prompt',async()=>{
    const t=terminal();
    const collect=()=>t.editor.secondaryInput('tasks',()=>taskBlock(t.prompt,new AbortController().signal));
    const cancelled=collect();
    t.send('discard this\x1b[D\x1b[D\x1b');
    expect(await cancelled).toBe('');
    const fresh=collect();
    t.send('new task\r/end\r');
    expect(await fresh).toBe('new task');
  });

  it('isolates task collection and refuses a pasted terminator with trailing commands',async()=>{
    const t=terminal();
    const collect=()=>t.editor.secondaryInput('tasks',()=>taskBlock(t.prompt,new AbortController().signal));
    const bad=collect();
    t.send(paste('first\n/end\n/claude do not execute'));
    expect(await bad).toBe('');
    const good=collect();
    t.send(paste('one\ntwo'));
    t.send('\r/end\r');
    expect(await good).toBe('one\ntwo');
    const next=t.read();t.send('resume\r');
    expect(await next).toEqual({text:'resume',literal:false});
  });

  it('offers local command completion, aliases and shortcuts without dispatching agents',async()=>{
    const t=terminal();
    const help=t.read();
    t.send('?');await repaint();
    expect(t.take()).toContain('Ctrl+O');
    t.send('?\x15/cla\tinspect\r');
    const result=await help;
    expect(result).toEqual({text:'/claude inspect',literal:false});
    expect(agentIntent(result.text)).toEqual({provider:'claude',task:'inspect'});
    expect(agentIntent('/QCODER')).toMatchObject({provider:'qcoder'});
    expect(agentIntent('/codexx')).toBeUndefined();
    expect(workIntent('work on build plans')).toBe('build-tracker-canonical-master');
    expect(workIntent('/work Sample_ID')).toBe('Sample_ID');
    expect(workIntent('/work ../test')).toBeUndefined();
    for(const [line,mode] of [['/bypass','bypass-permissions'],['/MANUAL','manual'],['/auto','auto'],['/plan','plan']]){
      expect(t.mode.command(line)).toBe(true);
      expect(t.mode.current).toBe(mode);
    }
  });

  it('hides previous details until Ctrl+O, scrolls them, and restores the same draft',async()=>{
    const t=terminal(), reply=t.read(Array.from({length:24},(_,i)=>'trace line '+i).join('\n'));
    t.send('draft');
    await repaint();
    expect(t.take()).not.toContain('trace line');
    t.send('\x0f');
    await repaint();
    expect(t.take()).toContain('trace line 0');
    t.send('\x1b[6~');
    await repaint();
    expect(t.take()).toContain('trace line 23');
    t.send('\x0f');
    await repaint();
    expect(t.take()).not.toContain('trace line');
    t.send(' complete\r');
    expect(await reply).toEqual({text:'draft complete',literal:false});
  });

  it('wraps wide characters after resize and keeps the entire draft available',async()=>{
    const t=terminal(), reply=t.read();
    const line='界'.repeat(36)+'e\u0301';
    t.send(line);await repaint();t.take();
    t.output.columns=34;t.output.rows=9;t.output.emit('resize');
    await repaint();
    const rows=t.take().split(/\r?\n/);
    expect(rows.length).toBeGreaterThan(4);
    expect(rows.length).toBeLessThanOrEqual(9);
    expect(rows.every(row=>stringWidth(row)<=34)).toBe(true);
    t.send('\x7f\r');
    expect(await reply).toEqual({text:'界'.repeat(36),literal:false});
  });

  it('discards interrupted bracketed input without running it and lets Ctrl+C stop active work',async()=>{
    const t=terminal(), reply=t.read();
    t.send(start+'/claude ignored\r/auto');
    t.send('\x03');
    await repaint();
    expect(t.take()).not.toContain('ignored');
    expect(t.mode.current).toBe('plan');
    t.send('/work\r'+end+'resume\r');
    expect(await reply).toEqual({text:'resume',literal:false});
    t.send(start+'ignored');
    t.send('\x03');
    expect(t.cancel).toHaveBeenCalledOnce();
  });

  it('refuses a partial oversized paste and recovers on Ctrl+U without losing the next line',async()=>{
    const t=terminal(), reply=t.read();
    t.send('do not submit');
    t.send(paste('X'.repeat(MAX_PROMPT_CHARS+1))+'\r');
    await repaint();
    expect(t.take()).toContain('Ctrl+U');
    t.send('\x15safe\r');
    expect(await reply).toEqual({text:'safe',literal:false});
  });

  it('stashes a literal draft, restores it and excludes redacted submissions from history',async()=>{
    const t=terminal(), first=t.read();
    t.send(paste('/work status')+'\x13'+'password=example');
    await repaint();
    expect(t.take()).not.toContain('password=example');
    t.send(enter);
    expect(await first).toMatchObject({text:'password=example'});
    expect(t.take()).not.toContain('password=example');
    const second=t.read();
    t.send('\x1b[A\x13\r');
    expect(await second).toEqual({text:'/work status',literal:true});
  });

  it('shows a live timer while busy, ignores queued letters, and stops the timer on return',async()=>{
    const t=terminal();
    vi.useFakeTimers({toFake:['setInterval','clearInterval','Date']});
    t.editor.working();
    t.send('discard\r');
    vi.advanceTimersByTime(2050);
    expect(t.take()).toMatch(/Working.*2s/);
    t.editor.idle();
    vi.advanceTimersByTime(3000);
    expect(t.take()).not.toContain('Working');
    const reply=t.read();
    t.send('fresh\r');
    expect(await reply).toEqual({text:'fresh',literal:false});
  });

  it('recovers the draft when history is closed and supports Shift+Tab after a wide character',async()=>{
    const t=terminal(), first=t.read();
    t.send('earlier\r');
    await first;
    const second=t.read();
    t.send('界 draft\x1b[A\x1b[B'+shiftTab+'!\r');
    expect(await second).toEqual({text:'界 draft!',literal:false});
    expect(t.mode.current).toBe('bypass-permissions');
  });

  it('interrupts active work separately from clearing drafts and restores raw mode on exit',async()=>{
    const t=terminal();
    expect(t.input.isRaw).toBe(true);
    expect(t.raw()).toContain('\x1b[?2004h');
    t.send('\x03');
    expect(t.cancel).toHaveBeenCalledOnce();
    const reply=t.read();
    t.send('drop\x03retain\r');
    expect(await reply).toEqual({text:'retain',literal:false});
    const end=t.read();
    t.send('\x03\x03');
    expect(await end).toEqual({text:'/exit',literal:false});
    t.close();
    expect(t.input.isRaw).toBe(false);
    expect(t.input.listenerCount('keypress')).toBe(0);
    expect(t.raw()).toContain('\x1b[?2004l');
    expect(t.output.listenerCount('resize')).toBe(0);
  });
});
