import { afterEach, describe, expect, it, vi } from 'vitest';

import { AdkClient, AdkError } from '../src/prime/agents.js';

function response(instruction: unknown): Response {
  return new Response(JSON.stringify({ name: 'helper', role: 'assist', instruction }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function definition(instruction?: string): Record<string, unknown> {
  return {
    name: 'helper',
    role: 'assist',
    skills: [],
    capabilities: [],
    ...(instruction === undefined ? {} : { instruction }),
  };
}

describe('agent instruction redaction placeholders', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['use [REDACTED] here', 'use [REDACTED PRIVATE KEY] here'])('rejects %s before sending a PUT request', async (instruction) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const client = new AdkClient();

    await expect(client.updateAgent('helper', definition(instruction))).rejects.toBeInstanceOf(AdkError);
    await expect(client.updateAgent('helper', definition(instruction))).rejects.toMatchObject({ status: 400 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sends ordinary instruction text exactly once and keeps the reply redacted', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response('[REDACTED]'));
    const client = new AdkClient();
    const instruction = 'Use the fixture value only';

    const result = await client.updateAgent('helper', definition(instruction));
    const [url, options] = fetchSpy.mock.calls[0] as [URL, RequestInit];
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(new URL(url).pathname).toBe('/agents/helper');
    expect(options.method).toBe('PUT');
    expect(JSON.parse(options.body as string).instruction).toBe(instruction);
    expect(result.instruction).toBe('[REDACTED]');
  });

  it('sends an update without an instruction field', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response('[REDACTED]'));
    const client = new AdkClient();

    await client.updateAgent('helper', definition());

    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);
    expect(body).not.toHaveProperty('instruction');
  });

  it('keeps placeholder text when creating an agent', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response('[REDACTED PRIVATE KEY]'));
    const client = new AdkClient();

    await client.createAgent(definition('use [REDACTED PRIVATE KEY] here'));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect((fetchSpy.mock.calls[0][1] as RequestInit).method).toBe('POST');
    expect(JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string).instruction)
      .toBe('use [REDACTED PRIVATE KEY] here');
  });
});
