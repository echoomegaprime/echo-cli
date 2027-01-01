import { describe, expect, it } from 'vitest';
import { checkClaims, extractClaims } from '../src/code/claims.js';

const words = [
  'task-oriented', 'Task-oriented', 'request-response', 'build-system', 'job-seeker', 'run_command',
];
const paths = ['src/request-handler.ts', 'lib/task-runner.ts'];
const ids = [
  'run_0123456789', 'run_7f3k9q2m', 'esh_20261030100020_90f92e76', 'job_20261101_feedfacecafe',
  'build-abcdef1', 'TASK-ABC123', '#49135',
];
const claimIn = (answer: string, kind: string, value: string) => {
  const start = answer.indexOf(value);
  return { kind, value, start, end: start + value.length };
};

describe('words that start like an id', () => {
  it.each(words)('does not claim %s', word => {
    for (const answer of [word, `This is a ${word} design.`, `It is **${word}**, as planned.`]) {
      expect(extractClaims(answer), answer).toEqual([]);
    }
  });

  it('reports nothing for an answer that only contains such words', () => {
    expect(checkClaims(`We discussed ${words.join(', ')}.`, ['unrelated evidence'])).toEqual({
      total: 0, verified: 0, unverified: [], byKind: {},
    });
  });

  it.each(paths)('claims the whole path %s', path => {
    const answer = `Open ${path}.`;
    expect(extractClaims(answer)).toEqual([claimIn(answer, 'path', path)]);
  });

  it('verifies a path by the path and not by a word in its name', () => {
    const path = 'src/request-handler.ts';
    const answer = `The fix is in ${path}.`;
    expect(checkClaims(answer, ['The request-handler is slow.'])).toEqual({
      total: 1,
      verified: 0,
      unverified: [claimIn(answer, 'path', path)],
      byKind: { path: { total: 1, unverified: 1 } },
    });
    expect(checkClaims(answer, [`I read ${path} today.`])).toEqual({
      total: 1, verified: 1, unverified: [], byKind: { path: { total: 1, unverified: 0 } },
    });
  });

  it.each(ids)('still claims and checks the id %s', id => {
    const answer = `The task-oriented entry ${id} is done.`;
    const claim = claimIn(answer, 'id', id);
    expect(extractClaims(answer)).toEqual([claim]);
    expect(checkClaims(answer, ['nothing']).unverified).toEqual([claim]);
    expect(checkClaims(answer, [`Look at ${id} first`])).toMatchObject({
      total: 1, verified: 1, unverified: [],
    });
  });
});
