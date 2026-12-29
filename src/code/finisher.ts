import { spawn } from 'node:child_process';
import type { ChildProcess, ChildProcessByStdio } from 'node:child_process';
import { once } from 'node:events';
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';

export interface FinisherOptions { write: (text: string) => void; signal?: AbortSignal }
/** Everything written for one message, line breaks included, stays within this many characters. */
const MESSAGE_CHARS = 500;
/** cmd.exe acts on these even inside quotes; a last backslash would escape the closing quote. */
const CMD_UNSAFE = /["%!^&|<>\r\n]|\\$/;

/** The arguments of a /finisher line, or undefined for any other line. Typed quotes are text. */
export function finisherArgs(line: string): string[] | undefined {
  const match = /^\/finisher(?:\s+([\s\S]*))?$/.exec(line.trim());
  if (!match) return undefined;
  const words = match[1] ?? 'status', [word] = words.split(/\s/, 1);
  const text = words.slice(word.length).trim();
  if (word === 'do') {
    const repo = /(?:^|\s)--repo\s+(\S+)$/.exec(text);
    const order = repo ? text.slice(0, repo.index).trim() : text;
    if (!order) throw new Error('Write the order text after /finisher do');
    return repo ? ['do', order, '--repo', repo[1]] : ['do', order];
  }
  if (word === 'answer' && text) {
    const [id] = text.split(/\s/, 1), answer = text.slice(id.length).trim();
    return answer ? ['answer', id, answer] : ['answer', id];
  }
  return words.split(/\s+/);
}

function isProgram(file: string): boolean {
  try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
}
function findFinisher(): string {
  const names = process.platform === 'win32'
    ? ['finisher.exe', 'finisher.ps1', 'finisher.cmd'] : ['finisher'];
  const folders = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  const found = names.flatMap(name => folders.map(folder => resolve(folder, name))).find(isProgram);
  if (!found) throw new Error('it was not found on PATH');
  return found;
}
const system32 = () => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
/** PowerShell also ends a single-quoted string at U+2018-U+201B, so every quote form is doubled. */
const literal = (value: string) => `'${value.replace(/['\u2018-\u201b]/g, '$&$&')}'`;

function start(args: string[]): ChildProcessByStdio<null, Readable, Readable> {
  const windows = process.platform === 'win32';
  let file = findFinisher(), argv = args;
  if (windows && !file.endsWith('.exe')) {
    if (file.endsWith('.cmd') && [file, ...args].some(value => CMD_UNSAFE.test(value))) {
      throw new Error('the text contains characters that cmd.exe would interpret');
    }
    // A script refused by the execution policy sets no exit code, only $?.
    const script = [
      "$ProgressPreference='SilentlyContinue'",
      'try{[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)}catch{}',
      `& ${[file, ...args].map(literal).join(' ')}`,
      '$ok=$?',
      'if($null -ne $LASTEXITCODE){exit $LASTEXITCODE}',
      'if(!$ok){exit 1}',
    ].join('\n');
    file = join(system32(), 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    argv = ['-NoLogo', '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text',
      '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  }
  // On POSIX the program leads its own process group, so its children can be stopped with it.
  return spawn(file, argv, {
    detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Ends the local program and its children; false when that could not be confirmed. */
async function stopTree({ pid }: ChildProcess): Promise<boolean> {
  if (!pid) return true;
  try {
    if (process.platform !== 'win32') { process.kill(-pid, 'SIGKILL'); return true; }
    const killer = spawn(join(system32(), 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'],
      { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    const [code] = await once(killer, 'exit');
    return code === 0;
  } catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH'; }
}

/** Runs the owner's finisher program without a shell. Every failure becomes a short message. */
export async function runFinisher(args: string[], options: FinisherOptions): Promise<void> {
  const { signal } = options;
  if (signal?.aborted) return;
  let lineOpen = false;
  const write = (text: string) => {
    if (!text) return;
    lineOpen = !text.endsWith('\n');
    try { options.write(text); } catch { /* A failed display must not end the chat. */ }
  };
  const say = (message: string) => {
    // Two characters are kept for the line breaks; a character cut in half is dropped.
    const text = message.slice(0, MESSAGE_CHARS - 2).replace(/[\uD800-\uDBFF]$/, '');
    write(`${lineOpen ? '\n' : ''}${text}\n`);
  };
  const notStarted = (error: unknown) =>
    `finisher was not started: ${error instanceof Error ? error.message : 'unknown error'}`;
  let child: ReturnType<typeof start>;
  try { child = start(args); } catch (error) { say(notStarted(error)); return; }
  await new Promise<void>(done => {
    let errors = '', ended = false;
    const end = (message?: string) => {
      if (ended) return;
      ended = true; signal?.removeEventListener('abort', stop);
      if (message) say(message);
      done();
    };
    const stop = async () => {
      ended = true;
      const stopping = stopTree(child);
      // A child that keeps the output open must not hold up the chat.
      child.stdout.destroy(); child.stderr.destroy();
      const stopped = await stopping;
      child.unref();
      say((args[0] === 'watch' ? "Watching stopped. The Finisher's work goes on."
        : 'Stopped waiting for an answer. The Finisher may already have the request; '
          + 'its work goes on.')
        + (stopped ? '' : ' The local finisher program may still be running.'));
      done();
    };
    child.stdout.setEncoding('utf8').on('data', write);
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      if (errors.length < MESSAGE_CHARS) errors += text.slice(0, MESSAGE_CHARS);
    });
    child.on('error', error => end(notStarted(error)));
    // Unlike exit, close comes after all output was read.
    child.on('close', (code, killedBy) => {
      if (code === 0) { end(); return; }
      const reason = code === null ? `signal ${killedBy}` : `exit code ${code}`;
      end(`finisher ended with ${reason}${errors.trim() ? `: ${errors.trim()}` : ''}`);
    });
    signal?.addEventListener('abort', stop, { once: true });
  });
}
