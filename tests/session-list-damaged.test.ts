import { afterEach, describe, expect, it } from 'vitest';
import {
  linkSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, readlinkSync,
  renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from '../src/code/sessions.js';
import { Workspace } from '../src/code/workspace.js';

const roots: string[] = [];
/** Two healthy sessions, the first with one pending and one rejected proposal. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'echo-list-damaged-')); roots.push(root);
  const project = join(root, 'project'); mkdirSync(project);
  const ws = new Workspace(project), store = new SessionStore(join(root, 'sessions'));
  const first = store.create(project, 'local'), second = store.create(project, 'other');
  store.addProposal(first.id, ws.propose('a.txt', 'a'));
  store.addProposal(first.id, { ...ws.propose('b.txt', 'b'), status: 'rejected' });
  const { workspace } = first;
  const healthy = [
    { id: first.id, workspace, model: 'local', status: 'idle', pending: 1 },
    { id: second.id, workspace, model: 'other', status: 'idle', pending: 0 },
  ];
  return { root, project, store, healthy };
}
/** Links are recorded by target, as Windows cannot read a file through a junction. */
function snapshot(directory: string) {
  return readdirSync(directory).sort().map(name => {
    const path = join(directory, name), stat = lstatSync(path), { mtimeMs, nlink, size } = stat;
    const content = stat.isSymbolicLink() ? readlinkSync(path) : readFileSync(path, 'utf8');
    return { name, mtimeMs, nlink, size, content };
  });
}
const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
function rewrite(path: string, change: object) {
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), ...change }));
}
/** Each entry turns a valid session file into one that get refuses. */
const damage: Record<string, (path: string, outside: string) => void> = {
  'cut-off JSON': path => writeFileSync(path, readFileSync(path, 'utf8').slice(0, -20)),
  'another version': path => rewrite(path, { version: 2 }),
  'more than 4 MiB': path => rewrite(path, {
    messages: [{ role: 'user', content: 'x'.repeat(4 * 1024 * 1024) }],
  }),
  'a hard link': (path, outside) => linkSync(path, outside),
  'a symbolic link': (path, outside) => {
    renameSync(path, outside); symlinkSync(outside, path, 'junction');
  },
};
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

describe('session list with refused session files', () => {
  it.each(Object.keys(damage))('lists the healthy sessions next to a file with %s', kind => {
    const { root, project, store, healthy } = fixture();
    const { id } = store.create(project, 'refused-model');
    damage[kind](join(store.directory, `${id}.json`), join(root, 'outside.json'));
    const before = snapshot(store.directory);
    expect(store.list().sort(byId)).toEqual([...healthy].sort(byId));
    expect(snapshot(store.directory)).toEqual(before);
    expect(() => store.get(id)).toThrow();
  });
  it('lists the healthy sessions next to every kind of refused file at once', () => {
    const { root, project, store, healthy } = fixture();
    Object.values(damage).forEach((apply, index) => {
      const { id } = store.create(project, 'refused-model');
      apply(join(store.directory, `${id}.json`), join(root, `outside-${index}.json`));
    });
    expect(store.list().sort(byId)).toEqual([...healthy].sort(byId));
  });
  it('gives an empty list for an empty folder and throws once the folder is gone', () => {
    const { root } = fixture(), store = new SessionStore(join(root, 'empty'));
    expect(store.list()).toEqual([]);
    rmSync(store.directory, { recursive: true });
    expect(() => store.list()).toThrow();
  });
});
