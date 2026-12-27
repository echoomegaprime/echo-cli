import { describe, expect, it } from 'vitest';
import { checkClaims } from '../src/code/claims.js';

const unverified = (answer: string, ...evidence: string[]) =>
  checkClaims(answer, evidence).unverified.map(({ value }) => value);

describe('claim whole names', () => {
  it('does not verify a path or id that is only part of a longer one', () => {
    for (const [answer, evidence] of [
      ['src/port.ts', 'src/report.ts'],
      ['port.ts', 'my-port.ts'],
      ['port.ts', 'my_port.ts'],
      ['port.ts', 'src/nport.ts'],
      ['src/index.ts', 'src/index.tsx'],
      ['src/code', 'src/code2/agent.ts'],
      ['src/code', 'my-src/code/agent.ts'],
      ['/api/items', 'https://example.test/api/items2'],
      ['run_0123456789', 'run_0123456789abcdef'],
      ['run_0123456789', 'prerun_0123456789'],
      ['run_0123456789', 'my_run_0123456789'],
    ]) {
      expect(unverified(answer, evidence), `${answer} in ${evidence}`).toEqual([answer]);
    }
  });

  it('verifies a whole name that stands next to a longer one', () => {
    expect(unverified('src/port.ts', 'src/report.ts and src/port.ts')).toEqual([]);
    expect(unverified('src/index.ts', 'src/index.tsx', 'src/index.ts')).toEqual([]);
    expect(unverified('run_0123456789', 'run_0123456789abcdef run_0123456789')).toEqual([]);
  });

  it('verifies whole names in their usual surroundings', () => {
    for (const [answer, evidence] of [
      ['src/port.ts', 'port.ts'],
      ['src/port.ts', '/home/user/src/port.ts'],
      ['src/port.ts', '"src/port.ts"'],
      ['src/port.ts', 'I read src/port.ts.'],
      ['src/port.ts', 'SRC/Port.ts'],
      ['src/code', 'src/code/agent.ts'],
      ['src/test', 'src\\test\\agent.ts'],
      ['/api/items', 'https://example.test/api/items'],
      ['config.json', 'config.json.bak'],
      ['build-output-dir', 'build-output-dir'],
      ['run_0123456789', '"RUN_0123456789".'],
      ['run_0123456789', 'my-run_0123456789-log'],
    ]) {
      expect(unverified(answer, evidence), `${answer} in ${evidence}`).toEqual([]);
    }
  });

  it('verifies whole names directly after an escaped line break or tab in JSON text', () => {
    for (const separator of ['\n', '\t', '\r', '\r\n']) {
      for (const name of ['port.ts', 'src/code', 'run_0123456789']) {
        const evidence = JSON.stringify({ content: `first${separator}${name}` });
        expect(unverified(name, evidence), evidence).toEqual([]);
      }
    }
  });

  it('keeps the results for other kinds of claims', () => {
    expect(unverified('https://example.test/a', 'https://example.test/abc')).toEqual([]);
    expect(unverified('0123456789ab', '0123456789abcdef')).toEqual([]);
    expect(unverified('Ticket #12345', JSON.stringify('first\n12345'))).toEqual(['#12345']);
  });
});
