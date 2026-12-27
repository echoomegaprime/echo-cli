import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_TOOLS, skills, ToolKit } from '../src/code/tools/index.js';
import { argsKey } from '../src/code/tools/util.js';

const roots: string[] = [];
const content = '# API\nText of the reference file.\n';
const reference = (file: string, name = 'sample') => ({ action: 'reference', name, file });
const call = (file: string, name?: string) =>
  ({ action: 'tool' as const, tool: 'skills', args: reference(file, name) });

afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

/** One installed skill named `sample` that lists the single reference file `api.md`. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'echo-skill-reference-'));
  roots.push(root);
  mkdirSync(join(root, 'references'));
  writeFileSync(join(root, 'SKILL.md'), '---\nname: sample\ndescription: Sample\n---\nBody\n');
  writeFileSync(join(root, 'references', 'api.md'), content);
  const config = { ...DEFAULT_TOOLS, skills: { roots: [root] } };
  const kit = new ToolKit(config, { now: () => 1000 }, [skills]);
  return () => kit.forTurn({ audience: 'owner' })!;
}

describe('skills reference file letter case', () => {
  it('reads the listed file after a refused request in another letter case', async () => {
    const tools = fixture()();
    const refused = await tools.execute(call('API.md'));
    const corrected = await tools.execute(call('api.md'));
    const repeat = await tools.execute(call('api.md'));

    expect(refused.result).toMatchObject({ ok: false });
    expect(corrected.result).toMatchObject({ ok: true, file: 'api.md', content });
    expect(corrected.result).not.toHaveProperty('deduplicated');
    expect(repeat.result).toMatchObject({ ok: true, file: 'api.md', content, deduplicated: true });
  });

  it('refuses another letter case after the listed file was read, also in a later turn', async () => {
    const turn = fixture(), tools = turn();
    await tools.execute(call('api.md'));
    const sameTurn = await tools.execute(call('API.md'));
    const laterTurn = await turn().execute(call('API.md'));

    expect(sameTurn.result).toMatchObject({ ok: false });
    expect(sameTurn.result).not.toHaveProperty('deduplicated');
    expect(laterTurn.result).toMatchObject({ ok: false });
  });

  it('serves the same file from the cache for a skill name in another letter case', async () => {
    const turn = fixture();
    await turn().execute(call('api.md'));
    const later = turn(), cached = await later.execute(call('api.md', 'SAMPLE'));

    expect(cached.result).toMatchObject({ ok: true, name: 'sample', file: 'api.md', content });
    expect(later.events[1]).toMatchObject({ type: 'tool_result', cache_hit: true });
  });

  it('keeps letter case in the key for the file argument only', () => {
    const key = argsKey('skills', reference('api.md'));
    expect(argsKey('skills', reference('API.md'))).not.toBe(key);
    expect(argsKey('skills', reference('api.md', 'SAMPLE'))).toBe(key);
    expect(argsKey('web_search', { query: ' Echo   CLI ' }))
      .toBe(argsKey('web_search', { query: 'echo cli' }));
  });
});
