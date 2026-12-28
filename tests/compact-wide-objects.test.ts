import { describe, expect, it } from 'vitest';
import { TOOL_MODULES, ToolKit, parseToolsConfig } from '../src/code/tools/index.js';
import { compact, redactDeep } from '../src/code/tools/util.js';

type Fields = Record<string, unknown>;
const wide = (count: number, content: (i: number) => unknown): Fields =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`service${i}`, content(i)]));
const long = (i: number) => `${i} `.padEnd(500, 'x');

/** Checks the stated number against the original object and returns the number of absent fields. */
function absent(result: unknown, original: Fields): number {
  const fields = result as Fields;
  const missing = Object.keys(original).filter(key => !Object.hasOwn(fields, key)).length;
  const extra = Object.keys(fields).filter(key => !Object.hasOwn(original, key));
  expect(extra).toHaveLength(missing ? 1 : 0);
  if (missing) expect(String(fields[extra[0]]).match(/\d+/g)).toEqual([String(missing)]);
  return missing;
}

async function callPlugin(answer: Fields, resultChars: number): Promise<Fields> {
  const config = parseToolsConfig({ budget: { resultChars }, mcp: { allow: ['esh:esh_status'] } });
  const kit = new ToolKit(config, { mcp: {
    list: async () => [{ id: 'esh', name: 'Shell', tools: [{ name: 'esh_status', inputSchema: {} }] }],
    call: async () => answer,
  } }, TOOL_MODULES);
  const outcome = await kit.forTurn({ audience: 'owner' })!.execute({
    action: 'tool', tool: 'mcp_plugins',
    args: { action: 'call', connection: 'esh', tool: 'esh_status' },
  });
  expect(JSON.stringify(outcome.result).length).toBeLessThanOrEqual(resultChars);
  return (outcome.result as { result: Fields }).result;
}

describe('compact with objects of more than 60 fields', () => {
  it('keeps every field when the result fits the budget', () => {
    const map = wide(75, () => 'running');
    for (const value of [map, { services: map }, { rows: [map] }]) {
      expect(compact(value, 6000)).toEqual(value);
    }
  });

  it('adds nothing to an object with 60 fields', () => {
    const map = wide(60, i => i);
    expect(compact(map, 6000)).toEqual(map);
  });

  it('states the absent fields within a budget of 700, also after a second compaction', () => {
    const map = wide(100, long), once = compact(map, 700), twice = compact(once, 700);
    const missing = absent(once, map);
    expect(missing).toBeGreaterThan(0);
    expect(missing).toBeLessThan(100);
    expect(absent(twice, map)).toBe(missing);
    for (const result of [once, twice]) {
      expect(JSON.stringify(result).length).toBeLessThanOrEqual(700);
    }
  });

  it('states the absent fields of nested objects', () => {
    const map = wide(80, long), row = wide(100, long);
    const result = compact({ map, rows: [row] }, 1500) as { map: Fields; rows: Fields[] };
    expect(absent(result.map, map)).toBeGreaterThan(0);
    expect(absent(result.rows[0], row)).toBeGreaterThan(0);
  });

  it('counts from the original object when a second compaction drops more fields', () => {
    const map = wide(100, long), once = compact(map, 6000);
    const twice = compact({ schema: once }, 1500) as { schema: Fields };
    expect(absent(twice.schema, map)).toBeGreaterThan(absent(once, map));
    const redacted = compact({ schema: redactDeep(once) }, 1500) as { schema: Fields };
    expect(redacted).toEqual(twice);
  });

  it('leaves the content of kept fields whole when it fits', () => {
    const map = wide(100, i => `${i} `.padEnd(100, 'x')), result = compact(map, 6000) as Fields;
    expect(absent(result, map)).toBeGreaterThan(0);
    const kept = Object.keys(map).filter(key => Object.hasOwn(result, key));
    expect(kept.length).toBeGreaterThan(0);
    for (const key of kept) expect(result[key]).toBe(map[key]);
  });

  it('never takes the name of an original field, kept or absent', () => {
    const first = { omitted_fields: 'mine', ...wide(100, long) };
    const last = { ...wide(100, long), omitted_fields: 'mine' };
    const result = compact(first, 700) as Fields;
    expect(absent(result, first)).toBeGreaterThan(0);
    expect(result.omitted_fields).toBe('mine');
    expect(absent(compact(compact(last, 6000), 700), last)).toBeGreaterThan(0);
  });

  it('treats an original field that looks like the added one as an original field', () => {
    const shaped = { omitted_fields: '…[5 more fields omitted]' };
    const last = { ...wide(75, long), ...shaped }, first = { ...shaped, ...wide(75, long) };
    for (const map of [last, first]) {
      const once = compact(map, 700);
      expect(absent(once, map)).toBeGreaterThan(0);
      expect(absent(compact(once, 700), map)).toBe(absent(once, map));
      expect(absent(compact(compact(map, 6000), 700), map)).toBeGreaterThan(0);
    }
    expect(compact(first, 700)).toMatchObject(shaped);
  });

  it('reads only a small part of a map that is far over the budget', () => {
    let reads = 0;
    const service = new Proxy(wide(40, () => 'running'), {
      get: (target, key) => { reads++; return Reflect.get(target, key); },
    });
    const map = wide(5000, () => service), result = compact(map, 6000);
    expect(reads).toBeLessThan(5000 * 40);
    expect(absent(result, map)).toBeGreaterThan(0);
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(6000);
  });

  it('shows the model all 75 entries of a plugin map or the number of absent ones', async () => {
    const small = wide(75, () => 'running'), large = wide(75, long);
    expect(await callPlugin(small, 6000)).toEqual(small);
    expect(absent(await callPlugin(large, 700), large)).toBeGreaterThan(0);
  });
});
