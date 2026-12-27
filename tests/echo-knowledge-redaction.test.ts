import { describe, expect, it, vi } from 'vitest';
import { echoKnowledge } from '../src/code/tools/echo-knowledge.js';
import { DEFAULT_TOOLS } from '../src/code/tools/config.js';
import { TOOL_MODULES, ToolKit, type SdkInvoke } from '../src/code/tools/index.js';

type Hit = { title: string; doc_id: string; path: string; snippet: string };
const signal = () => new AbortController().signal;
const key = () => [
  '-----BEGIN ',
  'RSA PRIVATE KEY-----\n',
  'Z'.repeat(80),
  '\n-----END ',
  'RSA PRIVATE KEY-----',
].join('');
const token = () => ['g', 'hp_', 'Q'.repeat(36)].join('');
const ordinary = (times: number) => 'ordinary '.repeat(times);
const environment = (sdk: SdkInvoke) =>
  ({ sdk, crystal: false, skillRoots: [], mcpAllow: [], now: () => 0 });
const returning = (value: unknown) => vi.fn<SdkInvoke>().mockResolvedValue(value);
const row = (fields: Record<string, unknown>) =>
  ({ title: 'Title', doc_id: 'doc-1', path: 'docs/one.md', ...fields });
const search = async (...rows: unknown[]) => {
  const args = { query: 'notes', limit: 5 };
  const result = await echoKnowledge.run(args, environment(returning({ hits: rows })), signal());
  return { result, hits: result.hits as Hit[] };
};
const read = (data: unknown) =>
  echoKnowledge.run({ doc_id: 'doc-1' }, environment(returning({ data })), signal());

describe('echo_knowledge redaction', () => {
  it.each(['snippet', 'content'])('redacts a key block that crosses the %s cap', async field => {
    const { hits } = await search(row({ [field]: `${ordinary(60)}${key()} after` }));
    expect(hits[0].snippet).toContain(ordinary(60));
    expect(hits[0].snippet).not.toContain('Z');
  });

  it('redacts a token that crosses the snippet or title cap', async () => {
    const { hits } = await search(row({
      title: `${ordinary(32)}${token()}`, snippet: `${ordinary(65)}${token()}`,
    }));
    expect(hits[0].title).toContain(ordinary(32));
    expect(hits[0].title).not.toContain('Q');
    expect(hits[0].snippet).toContain(ordinary(65));
    expect(hits[0].snippet).not.toContain('Q');
  });

  it('redacts a document title and body before their caps are applied', async () => {
    const result = await read({
      doc_id: 'doc-1', title: `${ordinary(32)}${token()}`, body_md: `${ordinary(1328)}${key()}`,
    });
    expect(result).toMatchObject({ ok: true, source: 'echo.knowledge.get', doc_id: 'doc-1' });
    expect(result.title).toContain(ordinary(32));
    expect(result.title).not.toContain('Q');
    expect(result.body).toContain(ordinary(1328));
    expect(result.body).not.toContain('Z');
  });

  it('keeps the pieces out of the runtime result and the recorded events', async () => {
    const sdk = returning({ hits: [
      row({ snippet: `${ordinary(60)}${key()}` }),
      row({ title: `${ordinary(32)}${token()}`, content: `${ordinary(65)}${token()}` }),
    ] });
    const kit = new ToolKit(DEFAULT_TOOLS, { sdk, now: () => 0 }, TOOL_MODULES);
    const tools = kit.forTurn({ audience: 'owner' });
    const outcome = await tools!.execute({
      action: 'tool', tool: 'echo_knowledge', args: { query: 'notes' },
    });
    for (const text of [JSON.stringify(outcome.result), JSON.stringify(tools!.events)]) {
      expect(text).toContain('ordinary ordinary');
      expect(text).not.toContain('ZZ');
      expect(text).not.toContain('QQ');
    }
  });

  it('keeps short ordinary text unchanged and still clips long ordinary snippets', async () => {
    const long = 'x'.repeat(2400);
    const { result, hits } = await search(
      row({ snippet: 'A short snippet' }), row({ doc_id: 'doc-2', snippet: long }),
    );
    expect(result).toMatchObject({ ok: true, source: 'echo.knowledge.search', hit_count: 2 });
    expect(hits[0]).toMatchObject(row({ snippet: 'A short snippet' }));
    expect(hits[1].doc_id).toBe('doc-2');
    expect(hits[1].snippet.startsWith('x'.repeat(600))).toBe(true);
    expect(hits[1].snippet.length).toBeLessThan(long.length);
    const doc = { doc_id: 'doc-1', title: 'Title', body_md: '# Short body' };
    expect(await read(doc)).toMatchObject({ ok: true, title: 'Title', body: '# Short body' });
  });

  it('still reports a read that returns no document as not ok', async () => {
    expect(await read({})).toMatchObject({ ok: false, doc_id: 'doc-1' });
  });
});
