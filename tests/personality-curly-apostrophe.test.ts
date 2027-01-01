import { describe, expect, it } from 'vitest';
import { PersonalityForge, scorePersonalities } from '../src/prime/personality.js';
import type { Turn } from '../src/prime/personality.js';

const straight = "Explain recursion like I'm five";
const curly = straight.replaceAll("'", '’');

/** Everything but the reported cues, whose apostrophe spelling is free. */
function outcome(prompt: string, history: Turn[] = []) {
  const { ranked, intent, tone } = scorePersonalities(prompt, history);
  return { ranked: ranked.map(({ id, score }) => ({ id, score })), intent, tone };
}
const user = (...contents: string[]): Turn[] =>
  contents.map(content => ({ role: 'user', content }));

describe('curly apostrophes preserve the personality choice', () => {
  it('ranks C-3PO first for the current message with the straight-apostrophe result', () => {
    expect(curly).not.toBe(straight);
    expect(outcome(curly).ranked[0]).toEqual({ id: 'c3po', score: 7 });
    expect(outcome(curly)).toEqual(outcome(straight));
  });

  it('finds the phrase in earlier user messages', () => {
    const result = outcome('and now?', user(curly, curly));
    expect(result.ranked[0]).toEqual({ id: 'c3po', score: 2.5 });
    expect(result).toEqual(outcome('and now?', user(straight, straight)));
    expect(outcome('and now?', user(curly))).toEqual(outcome('and now?', user(straight)));
  });

  it('selects C-3PO when nothing is pinned', async () => {
    const pick = await new PersonalityForge().select({ prompt: curly });
    expect(pick).toMatchObject({ id: 'c3po', pinned: false });
    expect(pick!.fragment).toContain('concise human-readable explanations');
  });

  it('keeps the other spellings and messages without the phrase as they were', () => {
    expect(outcome(straight).ranked[0]).toEqual({ id: 'c3po', score: 7 });
    expect(outcome('Explain recursion like im five').ranked[0]).toEqual({ id: 'c3po', score: 4 });
    expect(outcome('and now?').ranked[0]).toEqual({ id: 'echo', score: 1.5 });
    expect(outcome('it’s fine').ranked[0]).toEqual({ id: 'echo', score: 1.5 });
  });
});
