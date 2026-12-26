import {describe, expect, it} from 'vitest';
import {EnhanceError, parseEnhancement} from '../src/prime/enhance.js';

describe('parseEnhancement fenced content', () => {
  const text = 'Use this code:\n```ts\nconst settings = { enabled: true };\n```';
  const envelope = {text, added: ['code example'], warnings: ['Check the example before sending it.']};

  it('parses a bare JSON envelope whose text contains a code fence', () => {
    expect(parseEnhancement(JSON.stringify(envelope), 'write a settings example')).toEqual({
      ...envelope,
      addedSource: 'model',
    });
  });

  it('parses the same envelope inside an outer json fence', () => {
    const content = '```json\n' + JSON.stringify(envelope) + '\n```\n';
    expect(parseEnhancement(content, 'write a settings example')).toEqual({
      ...envelope,
      addedSource: 'model',
    });
  });

  it('keeps a plain-text answer containing a code fence whole', () => {
    expect(parseEnhancement('Try this:\n```js\nconst value = { enabled: true };\n```', 'try code')).toEqual({
      text: 'Try this:\n```js\nconst value = { enabled: true };\n```',
      added: ['Try this:', '```js', 'const value = { enabled: true }'],
      addedSource: 'derived',
    });
  });

  it('rejects empty content', () => {
    expect(() => parseEnhancement('   ', 'try code')).toThrow(EnhanceError);
  });
});
