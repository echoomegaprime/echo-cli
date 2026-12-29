import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Command } from 'commander';
import type { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runTurn } from '../src/code/agent.js';
import { registerCodeCommands } from '../src/code/commands.js';
import { finisherArgs, runFinisher } from '../src/code/finisher.js';

const { chat, spawnSpy } = vi.hoisted(() => ({
  chat: { lines: [] as string[], listeners: [] as number[], prompt: undefined as unknown },
  spawnSpy: vi.fn(),
}));
vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  spawnSpy.mockImplementation(actual.spawn);
  return { ...actual, spawn: spawnSpy };
});
vi.mock('node:readline/promises', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  const createInterface = () => {
    const prompt = Object.assign(new Emitter(), {
      question: async () => {
        chat.listeners.push(prompt.listenerCount('SIGINT'));
        return chat.lines.shift() ?? '/exit';
      },
      close: () => undefined,
    });
    chat.prompt = prompt;
    return prompt;
  };
  return { createInterface, default: { createInterface } };
});
vi.mock('../src/code/agent.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/code/agent.js')>(),
  runTurn: vi.fn(async () => ({ status: 'completed' })),
}));

const PROGRAM = String.raw`
const { spawn } = require('node:child_process');
const [word, beat] = process.argv.slice(2);
if (word === 'fail') {
  process.stderr.write('bad thing ' + 'x'.repeat(2000));
  process.exitCode = 3;
} else if (word === 'split') {
  const bytes = Buffer.from('€\n');
  process.stdout.write(bytes.subarray(0, 1));
  setTimeout(() => process.stdout.write(bytes.subarray(1)), 100);
} else if (word === 'watch') {
  const tick = 'setInterval(() => require("node:fs").appendFileSync(process.argv[1], "."), 20)';
  spawn(process.execPath, ['-e', tick, beat], { stdio: ['ignore', 'inherit', 'inherit'] });
  console.log('watching');
} else console.log(JSON.stringify(process.argv.slice(2)));
`;
const onWindows = process.platform === 'win32';
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
let root = '', bin = '', shown = '';
const write = (text: string) => { shown += text; };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'echo-finisher-')); bin = join(root, 'bin'); mkdirSync(bin);
  shown = ''; spawnSpy.mockClear(); vi.mocked(runTurn).mockClear();
  vi.stubEnv('PATH', bin);
});
afterEach(() => {
  Object.defineProperty(process, 'platform', platform);
  vi.unstubAllEnvs(); vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
function install() {
  if (!onWindows) {
    writeFileSync(join(bin, 'finisher'), `#!${process.execPath}\n${PROGRAM}`, { mode: 0o755 });
    return;
  }
  const script = join(root, 'program.cjs'); writeFileSync(script, PROGRAM);
  writeFileSync(join(bin, 'finisher.ps1'),
    `& '${process.execPath}' '${script}' @args\nexit $LASTEXITCODE\n`);
}
function pretendWindows(...names: string[]) {
  for (const name of names) writeFileSync(join(bin, name), '', { mode: 0o755 });
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
}

it.each([
  ['/finisher', ['status']],
  ['  /finisher  ', ['status']],
  ['/finisher status --json', ['status', '--json']],
  ['/finisher\tagents   3', ['agents', '3']],
  ['/finisher do Fix  "it" now --repo echo-cli',
    ['do', 'Fix  "it" now', '--repo', 'echo-cli']],
  ['/finisher do explain --repo in the help', ['do', 'explain --repo in the help']],
  ['/finisher do   keep $a %b% & `c`; d  ', ['do', 'keep $a %b% & `c`; d']],
  ['/finisher answer 12 yes, "both"  please', ['answer', '12', 'yes, "both"  please']],
  ['/finisher answer 12', ['answer', '12']],
  ['/finisher answer', ['answer']],
  ['/finisher done', ['done']],
  ['/finisherx', undefined],
  ['hello /finisher', undefined],
])('reads the arguments of %j', (line, expected) => {
  expect(finisherArgs(line)).toEqual(expected);
});
it.each(['/finisher do', '/finisher do --repo echo-cli'])('refuses %j without an order', line => {
  expect(() => finisherArgs(line)).toThrow(/order text/);
});

it('passes arguments unchanged and keeps split characters whole', async () => {
  install();
  // Windows PowerShell itself drops double quotes when a script calls a native program.
  const order = `Fix  $HOME; 50% & \`x\`${onWindows ? '' : ' "it"'} now`;
  await runFinisher(['do', order, '--repo', 'echo-cli'], { write });
  expect(JSON.parse(shown)).toEqual(['do', order, '--repo', 'echo-cli']);
  shown = '';
  await runFinisher(['split'], { write });
  expect(shown.trim()).toBe('€');
}, 60000);

it('reports a missing program and starts nothing', async () => {
  await runFinisher(['status'], { write });
  expect(shown).toMatch(/PATH/);
  expect(spawnSpy).not.toHaveBeenCalled();
});

it('reports an error exit in at most 500 characters', async () => {
  install();
  await runFinisher(['fail'], { write });
  expect(shown).toContain('exit code 3');
  expect(shown).toContain('bad thing');
  expect(shown.length).toBeLessThanOrEqual(500);
}, 60000);

it('stops a watch together with a child that keeps the output open', async () => {
  install();
  const beat = join(root, 'beat'), abort = new AbortController();
  const running = runFinisher(['watch', beat], { write, signal: abort.signal });
  await vi.waitFor(() => expect(existsSync(beat)).toBe(true), { timeout: 30000 });
  abort.abort();
  await running;
  expect(shown).toContain("Watching stopped. The Finisher's work goes on.");
  await delay(200);
  const size = statSync(beat).size;
  await delay(300);
  expect(statSync(beat).size).toBe(size);
  spawnSpy.mockClear();
  await runFinisher(['status'], { write, signal: abort.signal });
  expect(spawnSpy).not.toHaveBeenCalled();
}, 60000);

it('prefers the PowerShell script on Windows and quotes its arguments', async () => {
  pretendWindows('finisher.ps1', 'finisher.cmd');
  spawnSpy.mockImplementationOnce(() => { throw new Error('launch refused'); });
  await runFinisher(['do', 'it\'s "x" & $a'], { write });
  expect(shown).toContain('launch refused');
  const [file, argv, options] = spawnSpy.mock.calls[0];
  expect(file).toMatch(/powershell\.exe$/);
  expect(argv).not.toContain('-ExecutionPolicy');
  expect(options.shell).toBeUndefined();
  const script = Buffer.from(argv[argv.indexOf('-EncodedCommand') + 1], 'base64');
  expect(script.toString('utf16le'))
    .toContain(`& '${join(bin, 'finisher.ps1')}' 'do' 'it''s "x" & $a'`);
});

it('refuses text that cmd.exe would interpret', async () => {
  pretendWindows('finisher.cmd');
  await runFinisher(['do', 'a & b'], { write });
  expect(shown).toContain('cmd.exe');
  expect(spawnSpy).not.toHaveBeenCalled();
});

it('runs /finisher lines locally, rejects misspelled commands and sends only conversation to the model', async () => {
  install();
  const command = new Command().exitOverride(); registerCodeCommands(command);
  const description = command.commands.find(entry => entry.name() === 'chat')?.description();
  expect(description).toContain('/finisher'); expect(description).toContain('/exit');
  chat.lines = ['/finisher', '/finisher do', `/finisher watch ${join(root, 'beat')}`,
    '/finisherx', 'hello', '/exit'];
  chat.listeners = [];
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(process.stdout, 'write').mockImplementation(text => {
    write(String(text));
    if (String(text).includes('watching')) (chat.prompt as EventEmitter).emit('SIGINT');
    return true;
  });
  const terminal = process.stdin.isTTY; process.stdin.isTTY = true;
  try {
    await command.parseAsync(['chat', '--model', 'fixture', '--workspace', root,
      '--state-dir', join(root, 'state')], { from: 'user' });
  } finally { process.stdin.isTTY = terminal; }
  expect(shown).toContain('["status"]');
  expect(shown).toContain('order text');
  expect(shown).toContain('Watching stopped');
  expect(vi.mocked(console.log).mock.calls.some(([msg]) => String(msg).includes('Unknown terminal command'))).toBe(true);
  expect(vi.mocked(runTurn).mock.calls.map(([turn]) => turn.prompt)).toEqual(['hello']);
  expect(chat.listeners).toEqual([0, 0, 0, 0, 0, 0]);
}, 60000);
