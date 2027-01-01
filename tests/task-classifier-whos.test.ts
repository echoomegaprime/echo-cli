import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('questions with who is and where is contracted', () => {
  it.each([
    ["Who's the CEO of Nvidia", 'Who is the CEO of Nvidia', 'research'],
    ["who's the CEO of Nvidia?", 'who is the CEO of Nvidia?', 'research'],
    ["WHO'S THE CEO OF NVIDIA", 'WHO IS THE CEO OF NVIDIA', 'research'],
    ["Where's the Eiffel Tower", 'Where is the Eiffel Tower', 'research'],
    ["where's the Eiffel Tower?", 'where is the Eiffel Tower?', 'research'],
    ["Who's looking after my daughter", 'Who is looking after my daughter', 'general'],
    ["Where's FORGE", 'Where is FORGE', 'general'],
    // The status rule matches "is online", so the contraction must reach that rule too.
    ["Who's online?", 'Who is online?', 'general'],
    [
      "Where's the bug in src/code/agent.ts",
      'Where is the bug in src/code/agent.ts',
      'coding',
    ],
  ] as const)('scores %s like %s', (straight, spelledOut, expectedTask) => {
    const expected = classifyTask(spelledOut);

    expect(expected.task).toBe(expectedTask);
    for (const prompt of [straight, straight.replaceAll("'", '’')]) {
      expect(classifyTask(prompt).task).toBe(expectedTask);
      expect(classifyTask(prompt).scores).toEqual(expected.scores);
    }
  });

  it.each([
    'Who is the CEO of Nvidia',
    'Where is the Eiffel Tower',
  ])('keeps the scores of %s', (prompt) => {
    expect(classifyTask(prompt).scores).toEqual({
      coding: 0, long_context: 0, research: 1.5, general: 0,
    });
  });

  it('does not read whose as who is', () => {
    const result = classifyTask('Whose book is this');

    expect(result.task).toBe('general');
    expect(result.scores.research).toBe(0);
  });
});
