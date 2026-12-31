import { describe, expect, it } from 'vitest';
import { checkClaims, extractClaims, supportsClaim } from '../src/code/claims.js';

const PROJECT = String.raw`C:\Users\bob\project`;
const RELATIVE = String.raw`src\code`;
const ESCAPE_LIKE = String.raw`C:\tools\reports\new`;
const FOLDERS = [PROJECT, RELATIVE, ESCAPE_LIKE];
const json = (content: string) => JSON.stringify({ content });

const expectResult = (path: string, evidence: string, verified: boolean) => {
  const answer = `The folder is ${path}.`;
  const claims = extractClaims(answer);
  expect(claims.map(({ value }) => value)).toEqual([path]);
  expect(supportsClaim(claims[0], evidence), `${path} in ${evidence}`).toBe(verified);
  expect(checkClaims(answer, ['Where is it?', evidence]), `${path} in ${evidence}`).toMatchObject({
    total: 1, verified: verified ? 1 : 0, unverified: verified ? [] : claims,
  });
};

describe('claims that name a Windows folder', () => {
  it.each(FOLDERS)('verifies %s from the JSON text of a tool result', folder => {
    for (const content of [
      folder,
      `The folder is ${folder}.`,
      `"${folder}"`,
      `${folder}\nnext line`,
      `${folder}\\`,
      `${folder}\\nested\\agent.ts`,
      folder.toUpperCase(),
    ]) expectResult(folder, json(content), true);
  });

  it.each(FOLDERS)('verifies %s after a line break or tab in JSON text', folder => {
    for (const separator of ['\n', '\r\n', '\t']) {
      expectResult(folder, json(`first${separator}${folder}`), true);
    }
  });

  it('verifies a relative folder at the end of a longer path', () => {
    expectResult(RELATIVE, json(String.raw`C:\work\src\code`), true);
  });

  it.each([
    [PROJECT, String.raw`D:\Users\bob\project`],
    [PROJECT, String.raw`C:\Users\bob\other`],
    [PROJECT, String.raw`C:\Users\bob\project2`],
    [PROJECT, String.raw`C:\Users\bob\project2\agent.ts`],
    [PROJECT, String.raw`C:\Users\bob\project-old`],
    [PROJECT, String.raw`C:\Users\bob\project.old`],
    [PROJECT, String.raw`C:\Users\bob`],
    [RELATIVE, String.raw`my-src\code`],
    [RELATIVE, String.raw`my.src\code`],
    [RELATIVE, String.raw`C:\work\nsrc\code`],
    [RELATIVE, String.raw`src\code2`],
    [ESCAPE_LIKE, String.raw`C:\tools\reports\newer`],
  ])('does not verify %s from the different folder %s', (folder, other) => {
    expectResult(folder, json(other), false);
    expectResult(folder, json(`first\n${other}`), false);
  });

  it.each(FOLDERS)('verifies %s from plain text', folder => {
    expectResult(folder, `Look in ${folder} please`, true);
  });

  it.each([
    'src/code',
    '/home/bob/project',
    String.raw`C:\Users\bob\project\agent.ts`,
    'https://example.test/docs/setup',
  ])('still verifies %s from JSON text', value => {
    expectResult(value, json(`first\n${value}`), true);
  });
});
