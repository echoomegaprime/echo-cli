import { afterEach, describe, expect, it } from 'vitest';
import { StdioMcp } from '../src/prime/stdio.js';

// Before it answers a tool call or listing, this server sends its own requests and a notification.
const SERVER = `
import { createInterface } from 'node:readline';
const write = line => process.stdout.write(line + '\\n');
const send = message => write(JSON.stringify({ jsonrpc: '2.0', ...message }));
const tools = [{ name: 'echo', inputSchema: { type: 'object' } }];
let held;
function serverMessages(id) {
  send({ id, method: 'ping' });
  send({ id: String(id), method: 'ping' });
  send({ id: 9000, method: 'ping' });
  send({ method: 'notifications/message', params: { level: 'info', data: 'working' } });
}
function callTool(id, { name, arguments: args }) {
  if (name === 'held') { held = id; return; }
  if (name === 'refused') { send({ id, error: { code: -32000, message: 'refused' } }); return; }
  if (name === 'broken') { write('not json'); return; }
  if (name === 'release') send({ id: held, result: { released: true } });
  send({ id, result: { name, args } });
}
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') {
    send({ id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} } } });
  } else if (method === 'tools/list') {
    serverMessages(id);
    send({ id, result: { tools } });
  } else if (method === 'tools/call') {
    serverMessages(id);
    callTool(id, params);
  }
});
`;

const clients: StdioMcp[] = [];
afterEach(() => { for (const client of clients.splice(0)) client.close(); });
async function connect() {
  const args = ['--input-type=module', '-e', SERVER];
  const client = await StdioMcp.connect({ command: process.execPath, args }, 5000);
  clients.push(client);
  return client;
}

describe('stdio MCP messages that carry a method', () => {
  it('keeps a call pending until its real result arrives', async () => {
    const client = await connect();
    let settled = false;
    const held = client.call('held', {});
    const settle = () => { settled = true; };
    void held.then(settle, settle);
    await expect(client.call('echo', { n: 1 })).resolves.toEqual({ name: 'echo', args: { n: 1 } });
    expect(settled).toBe(false);
    await expect(client.call('release', {})).resolves.toEqual({ name: 'release', args: {} });
    await expect(held).resolves.toEqual({ released: true });
  });

  it('returns the listed tools and keeps later calls working', async () => {
    const client = await connect();
    const tools = [{ name: 'echo', inputSchema: { type: 'object' } }];
    await expect(client.listTools()).resolves.toEqual(tools);
    await expect(client.call('echo', { n: 2 })).resolves.toEqual({ name: 'echo', args: { n: 2 } });
    await expect(client.listTools()).resolves.toEqual(tools);
  });

  it('rejects a call that is then answered with an error and stays open', async () => {
    const client = await connect();
    await expect(client.call('refused', {})).rejects.toThrow('MCP owner rejected request');
    await expect(client.call('echo', { n: 3 })).resolves.toEqual({ name: 'echo', args: { n: 3 } });
  });

  it('still closes the connection on a line that is not valid JSON', async () => {
    const client = await connect();
    await expect(client.call('broken', {})).rejects.toThrow('Malformed MCP response');
    await expect(client.call('echo', {})).rejects.toThrow('MCP connection closed');
  });
});
