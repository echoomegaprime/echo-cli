import { describe, expect, it } from 'vitest';
import { slugName } from '../src/code/tools/autoagents.js';

// Accents are written as escapes so an editor cannot silently change how they are stored.
const accented = [
  ['Résumé helper', 'resume-helper'],
  ['Café Zürich', 'cafe-zurich'],
  ['ÉCOLE Ångström', 'ecole-angstrom'],
  ['Việt ñandú', 'viet-nandu'],
] as const;

describe('accented agent names', () => {
  it.each(accented)('turns %s into %s in either stored form', (name, slug) => {
    expect(name.normalize('NFD')).not.toBe(name.normalize('NFC'));
    expect(slugName(name.normalize('NFC'))).toBe(slug);
    expect(slugName(name.normalize('NFD'))).toBe(slug);
  });

  it('keeps one hyphen between accented words and none at the ends', () => {
    expect(slugName('  Été -- & café!  ')).toBe('ete-cafe');
  });

  it('keeps the result for names without accents', () => {
    expect(slugName('Invoice Watcher')).toBe('invoice-watcher');
    expect(slugName('Queue Scout!')).toBe('queue-scout');
    expect(slugName('a'.repeat(80))).toBe('a'.repeat(63));
  });

  it('gives undefined when no usable name remains', () => {
    for (const value of [undefined, null, 5, {}, '', '!!!', '́̈'])
      expect(slugName(value)).toBeUndefined();
  });
});
