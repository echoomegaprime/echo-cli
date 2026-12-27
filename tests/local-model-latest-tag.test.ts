import { afterEach, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { Command } from 'commander';
import { DEFAULT_MODELS, ModelRouter } from '../src/code/model-factory.js';
import { registerCodeCommands } from '../src/code/commands.js';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  vi.restoreAllMocks();
});

async function endpoint(models: string[]): Promise<string> {
  const server = createServer((request, response) => {
    if (request.url !== '/api/tags') { response.writeHead(404).end(); return; }
    response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ models: models.map(name => ({ name })) }));
  });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

function config(endpoint: string, model = 'qwen3') {
  return { ...DEFAULT_MODELS, endpoint, model, auto: { enabled: true, classifier: 'rules' as const, research: 'grok' as const, declineTo: 'qwen' as const } };
}

it('treats an untagged local model as latest across probing and auto routing', async () => {
  const router = new ModelRouter(config(await endpoint(['qwen3:latest'])));
  expect(await router.available('qwen')).toEqual({ available: true });
  expect((await router.report()).providers.find(provider => provider.id === 'qwen')).toMatchObject({ available: true, requested: 'qwen3' });
  expect((await router.route('say hello')).id).toBe('qwen');
});

it('keeps different tags unavailable and accepts an exact tagged name', async () => {
  const otherTag = new ModelRouter(config(await endpoint(['qwen3:thinking'])));
  expect(await otherTag.available('qwen')).toMatchObject({ available: false, reason: expect.any(String) });
  const explicit = new ModelRouter(config(await endpoint(['qwen3:latest']), 'qwen3:thinking'));
  expect(await explicit.available('qwen')).toMatchObject({ available: false, reason: expect.any(String) });
  const exact = new ModelRouter(config(await endpoint(['qwen3:thinking']), 'qwen3:thinking'));
  expect(await exact.available('qwen')).toEqual({ available: true });
});

it('doctor reports latest for an untagged selection and rejects another tag', async () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  async function run(model: string, models: string[]) {
    const command = new Command().exitOverride(); registerCodeCommands(command);
    await command.parseAsync(['doctor', '--model', model, '--endpoint', await endpoint(models)], { from: 'user' });
    return JSON.parse(String(output.mock.calls.at(-1)?.[0]));
  }
  expect(await run('qwen3', ['qwen3:latest'])).toMatchObject({ selected: 'qwen3', available: true });
  process.exitCode = undefined;
  expect(await run('qwen3', ['qwen3:thinking'])).toMatchObject({ selected: 'qwen3', available: false });
  expect(process.exitCode).toBe(2);
  process.exitCode = undefined;
});
