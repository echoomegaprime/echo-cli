import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { BrowserClient, BrowserError } from '../src/prime/browser.js';

// The stand-in relay runs the real probe against a fake document. No real Chrome is used.
afterEach(() => { vi.restoreAllMocks(); });
type Fake = Record<string, unknown>;
type Rpc = { type: string; tabId: number; expression?: string; text?: string };

/** A fake text input; the autocomplete value can be read only with getAttribute. */
function input(autocomplete: string | null, props: Fake = {}): Fake {
  return {
    localName: 'input', type: 'text', name: '', id: '', placeholder: '',
    disabled: false, readOnly: false, isContentEditable: false, shadowRoot: null,
    getAttribute: (key: string) => key === 'autocomplete' ? autocomplete : null, ...props,
  };
}
const page = (activeElement: Fake): Fake => ({ activeElement, designMode: 'off' });
const framed = (field: Fake): Fake =>
  page({ localName: 'iframe', shadowRoot: null, contentDocument: page(field) });

function relay(document: Fake) {
  const seen: Rpc[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const rpc = JSON.parse(String(init?.body)) as Rpc;
    seen.push(rpc);
    if (rpc.type !== 'cdp_evaluate') return Response.json({ ok: true, data: { typed: true } });
    const data: unknown = runInNewContext(String(rpc.expression), { document });
    return Response.json({ ok: true, data });
  });
  return { seen, client: new BrowserClient({ relayUrl: 'http://127.0.0.1:9780' }) };
}
async function expectRefused(document: Fake) {
  const { client, seen } = relay(document);
  const error = await client.type(5, 'hello').then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(BrowserError);
  expect(error).toMatchObject({ status: 400 });
  expect(seen.map(rpc => rpc.type)).toEqual(['cdp_evaluate']);
}
async function expectTyped(document: Fake) {
  const { client, seen } = relay(document);
  await expect(client.type(5, 'hello')).resolves.toEqual({ tab: 5, typed: true });
  expect(seen.map(rpc => rpc.type)).toEqual(['cdp_evaluate', 'cdp_type']);
  expect(seen.at(-1)).toEqual({ type: 'cdp_type', tabId: 5, text: 'hello' });
}

describe.each([
  { place: 'the top page', at: page },
  { place: 'a frame', at: framed },
])('BrowserClient.type and autocomplete values in $place', ({ at }) => {
  it.each([
    { name: 'code', value: 'one-time-code' },
    { name: 'code', value: 'cc-csc' },
    { name: 'number', value: 'cc-number' },
    { name: 'code', value: 'ONE-TIME-CODE' },
    { name: 'code', value: 'CC-CSC' },
    { name: 'number', value: 'CC-Number' },
    { name: 'number', value: 'section-pay billing cc-number' },
    { name: 'code', value: 'section-pay\n\tcc-csc' },
    { name: 'code', value: 'one-time-code webauthn' },
  ])('refuses a field named $name with $value', ({ name, value }) =>
    expectRefused(at(input(value, { name }))));
  it.each(['off', 'email', 'username', 'street-address', 'postal-code', '', null])(
    'types into a field with %s', value => expectTyped(at(input(value))));
  it('types into a field whose name only contains a marked value', () =>
    expectTyped(at(input('off', { name: 'acc-number' }))));
  it('refuses a password field whatever its autocomplete value', () =>
    expectRefused(at(input('off', { type: 'password' }))));
});
