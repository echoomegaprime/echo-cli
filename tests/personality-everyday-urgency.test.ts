import { describe, expect, it } from 'vitest';
import {
  PERSONALITY_IDS, PersonalityForge, personaFor, scorePersonalities,
} from '../src/prime/personality.js';
import type { Turn } from '../src/prime/personality.js';

const everyday = [
  'Quick question: how do I write a Python function that adds two numbers?',
  'Quick question: how do I calm down a crying baby?',
  'My grandmother died last night. Who should I call first?',
  'Where can I write down a quick shopping list?',
];
const specialist = [
  ['We found a vulnerability in the firewall, we need a fix asap', 'prometheus'],
  ["FORGE's gate is down, what do I check first", 'r2d2'],
  ['Roast my commit message lol', 'bree'],
] as const;
const user = (...contents: string[]): Turn[] =>
  contents.map(content => ({ role: 'user', content }));
const first = (prompt: string, history: Turn[] = []) =>
  scorePersonalities(prompt, history).ranked[0].id;

describe('everyday urgency does not pick a specialist personality', () => {
  it.each(everyday)('ranks Echo Prime first: %s', prompt => {
    expect(first(prompt)).toBe('echo');
  });

  it.each(everyday)('selects the Echo Prime fragment: %s', async prompt => {
    const pick = await new PersonalityForge().select({ prompt });
    expect(pick).toMatchObject({
      id: 'echo', pinned: false, fragment: personaFor('echo').fragment,
    });
  });

  it.each([...everyday, ...specialist.map(([prompt]) => prompt)])(
    'keeps a complete, ordered ranking: %s', prompt => {
      const { ranked } = scorePersonalities(prompt);
      expect(ranked.map(r => r.id).sort()).toEqual([...PERSONALITY_IDS].sort());
      const scores = ranked.map(r => r.score);
      expect(scores.every(Number.isFinite)).toBe(true);
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
    });

  it.each(specialist)('keeps the specialist for a real request: %s', (prompt, id) => {
    expect(first(prompt)).toBe(id);
  });

  it('counts specialist keywords from the last three user turns only', () => {
    const prompt = 'Is it still broken? I need a quick answer', topic = 'the systemd daemon keeps crashing';
    expect(first(prompt)).toBe('echo');
    expect(first(prompt, user(topic))).toBe('r2d2');
    expect(first(prompt, user(topic, 'ok', 'ok'))).toBe('r2d2');
    expect(first(prompt, user(topic, 'ok', 'ok', 'ok'))).toBe('echo');
  });

  it('still uses a pinned profile for every message', async () => {
    const forge = new PersonalityForge();
    forge.update({ pinned: 'prometheus' });
    for (const prompt of [...everyday, ...specialist.map(([text]) => text)]) {
      expect(await forge.select({ prompt })).toMatchObject({
        id: 'prometheus', pinned: true, fragment: personaFor('prometheus').fragment,
      });
    }
  });
});
