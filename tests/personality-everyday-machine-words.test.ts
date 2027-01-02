import { describe, expect, it } from 'vitest';
import {
  PERSONALITY_IDS, PersonalityForge, personaFor, scorePersonalities,
} from '../src/prime/personality.js';
import type { Turn } from '../src/prime/personality.js';

const everyday = [
  'What temperature should I bake salmon at?',
  'How can my sister and I reach a compromise about the holidays?',
  'What is coming up at the museum this weekend?',
  'Is anyone up for a board game tonight?',
  'Can we find a compromise about computer time for the kids?',
  'My birthday is coming up, any ideas for a cake?',
  'Who is picking up the kids today?',
  'What is Sam up to this weekend?',
];
const specialist = [
  ['The GPU temperature is 92 degrees.', 'r2d2'],
  ['Check the CPU temperature on the server.', 'r2d2'],
  ['What is the temperature of forge-2?', 'r2d2'],
  ['Is forge-2 up?', 'r2d2'],
  ['Is gateway.local reachable?', 'r2d2'],
  ['Is redis down?', 'r2d2'],
  ['Is redis down for everyone or just me?', 'r2d2'],
  ['Is node-4 up to date?', 'r2d2'],
  ['Is staging up?', 'r2d2'],
  ['Why is staging down?', 'r2d2'],
  ['Check the server for signs of compromise', 'prometheus'],
  ['Look for indicators of compromise', 'prometheus'],
  ['Did the attacker compromise our account?', 'prometheus'],
] as const;
const all = [...everyday, ...specialist.map(([prompt]) => prompt)];
const user = (...contents: string[]): Turn[] =>
  contents.map(content => ({ role: 'user', content }));
const first = (prompt: string, history: Turn[] = []) =>
  scorePersonalities(prompt, history).ranked[0].id;

describe('everyday uses of machine and security words', () => {
  it.each(everyday)('ranks Echo Prime first: %s', prompt => {
    expect(first(prompt)).toBe('echo');
  });

  it.each(everyday)('selects the Echo Prime fragment: %s', async prompt => {
    const pick = await new PersonalityForge().select({ prompt });
    expect(pick).toMatchObject({
      id: 'echo', pinned: false, fragment: personaFor('echo').fragment,
    });
  });

  it.each(specialist)('keeps the specialist for a real request: %s', (prompt, id) => {
    expect(first(prompt)).toBe(id);
  });

  it.each(all)('keeps a complete, ordered ranking: %s', prompt => {
    const { ranked } = scorePersonalities(prompt);
    expect(ranked.map(r => r.id).sort()).toEqual([...PERSONALITY_IDS].sort());
    const scores = ranked.map(r => r.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it('reads earlier user turns by the same rule', () => {
    const baking = everyday[0], machine = 'Check the CPU temperature on the server.';
    expect(first('and now?', user(baking, baking))).toBe('echo');
    expect(first('and now?', user(machine, machine))).toBe('r2d2');
  });

  it('still uses a pinned profile for every message', async () => {
    const forge = new PersonalityForge();
    forge.update({ pinned: 'bree' });
    for (const prompt of all) {
      expect(await forge.select({ prompt })).toMatchObject({
        id: 'bree', pinned: true, fragment: personaFor('bree').fragment,
      });
    }
  });
});
