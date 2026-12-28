import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { BrowserClient, BrowserError } from '../src/prime/browser.js';

// The stand-in relay runs the real probe against a fake document. No real Chrome is used.
afterEach(() => { vi.restoreAllMocks(); });
type Fake = Record<string, unknown>;
type Rpc = { type: string; tabId: number; expression?: string; text?: string };

/** A fake element; `attrs` holds what only getAttribute can see. */
function el(tag: string, props: Fake = {}, attrs: Record<string, string> = {}): Fake {
  return {
    tagName: tag.toUpperCase(), nodeName: tag.toUpperCase(), localName: tag, nodeType: 1,
    id: '', name: '', type: tag === 'input' ? 'text' : '', placeholder: '',
    disabled: false, readOnly: false, isContentEditable: false, shadowRoot: null,
    getAttribute: (key: string) => attrs[key] ?? null, ...props,
  };
}
/** A fake document; without `active` only its body is focused. */
function page(active?: Fake, props: Fake = {}): Fake {
  const body = el('body');
  return { activeElement: active ?? body, body, designMode: 'off', ...props };
}
const frame = (doc: Fake) => el('iframe', { contentDocument: doc, contentWindow: { document: doc } });
const closedFrame = () => el('iframe', {
  contentDocument: null,
  contentWindow: { get document(): never { throw new Error('cross-origin'); } },
});
const host = (active: Fake | null) => el('x-login', { shadowRoot: { activeElement: active } });
const password = () => el('input', { type: 'password' });

function relay(document: Fake) {
  const seen: Rpc[] = [];
  const answers: unknown[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const rpc = JSON.parse(String(init?.body)) as Rpc;
    seen.push(rpc);
    if (rpc.type !== 'cdp_evaluate') return Response.json({ ok: true, data: { typed: true } });
    const data: unknown = runInNewContext(String(rpc.expression), { document });
    answers.push(data);
    return Response.json({ ok: true, data });
  });
  return { seen, answers, client: new BrowserClient({ relayUrl: 'http://127.0.0.1:9780' }) };
}
async function expectRefused(document: Fake, answer: string) {
  const { client, seen, answers } = relay(document);
  const error = await client.type(5, 'hello').then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(BrowserError);
  expect(error).toMatchObject({ status: 400 });
  expect(seen.map(rpc => rpc.type)).toEqual(['cdp_evaluate']);
  expect(answers).toEqual([answer]);
}
async function expectTyped(document: Fake) {
  const { client, seen, answers } = relay(document);
  await expect(client.type(5, 'hello')).resolves.toEqual({ tab: 5, typed: true });
  expect(seen.map(rpc => rpc.type)).toEqual(['cdp_evaluate', 'cdp_type']);
  expect(seen.at(-1)).toEqual({ type: 'cdp_type', tabId: 5, text: 'hello' });
  expect(answers).toEqual(['ok']);
}

/** Every place a field can have focus. */
const places: { place: string; at: (field: Fake) => Fake }[] = [
  { place: 'the top page', at: field => page(field) },
  { place: 'a frame', at: field => page(frame(page(field))) },
  { place: 'an open shadow root', at: field => page(host(field)) },
  { place: 'a frame in a frame', at: field => page(frame(page(frame(page(field))))) },
  { place: 'a frame in a shadow root', at: field => page(host(frame(page(field)))) },
  { place: 'a shadow root in a frame', at: field => page(frame(page(host(field)))) },
  { place: 'a shadow root in a shadow root', at: field => page(host(host(field))) },
];

describe.each(places)('BrowserClient.type with focus in $place', ({ at }) => {
  it('refuses a password input', () => expectRefused(at(password()), 'secret'));
  it.each([
    { by: 'name', field: el('input', { name: 'user_pwd' }) },
    { by: 'id', field: el('input', { id: 'otp' }) },
    { by: 'placeholder', field: el('input', { placeholder: 'Security code' }) },
    { by: 'autocomplete', field: el('input', {}, { autocomplete: 'cc-card' }) },
    { by: 'aria-label', field: el('input', {}, { 'aria-label': 'Access token' }) },
  ])('refuses a text field whose $by is telling', ({ field }) => expectRefused(at(field), 'secret'));
  it.each([
    { what: 'link', field: el('a') },
    { what: 'button', field: el('button', { type: 'submit' }) },
    { what: 'checkbox', field: el('input', { type: 'checkbox' }) },
    { what: 'read-only input', field: el('input', { readOnly: true }) },
  ])('refuses a $what as not editable', ({ field }) => expectRefused(at(field), 'none'));
  it.each([
    { what: 'text input', field: el('input', { name: 'q' }) },
    { what: 'textarea', field: el('textarea', { type: 'textarea' }) },
    { what: 'content editable element', field: el('div', { isContentEditable: true }) },
  ])('types into a $what', ({ field }) => expectTyped(at(field)));
});

describe('BrowserClient.type focus probe', () => {
  it('refuses a frame that cannot be read, at any depth', async () => {
    await expectRefused(page(closedFrame()), 'secret');
    vi.restoreAllMocks();
    await expectRefused(page(host(frame(page(closedFrame())))), 'secret');
  });
  it.each([
    { what: 'only the body', document: page() },
    { what: 'no element', document: page(undefined, { activeElement: null }) },
    { what: 'only the body of a frame', document: page(frame(page())) },
    { what: 'a host with no inner focus', document: page(host(null)) },
  ])('refuses when $what is focused', ({ document }) => expectRefused(document, 'none'));
  it('types into the body of a rich text frame', () =>
    expectTyped(page(frame(page(undefined, { designMode: 'on' })))));
  it('sends the same fixed expression whatever the caller types', async () => {
    const { client, seen } = relay(page(el('input')));
    await client.type(5, 'first caller text');
    await client.type(6, 'other caller text');
    const sent = seen.filter(rpc => rpc.type === 'cdp_evaluate').map(rpc => rpc.expression);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBe(sent[1]);
    expect(sent[0]).toContain('document.activeElement');
    expect(sent[0]).not.toContain('caller text');
  });
});
