import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('curly apostrophes preserve task classification and scores', () => {
  it.each([
    ["I'm exhausted today", 'general'],
    ["I'm feeling anxious tonight", 'general'],
    ["Don't let me forget the dentist this week", 'general'],
    ["What's broken on FORGE right now?", 'general'],
    ["Here's the recording from the meeting", 'long_context'],
  ] as const)('matches the straight-apostrophe result for %s', (straight, expectedTask) => {
    const curly = straight.replaceAll("'", '’');
    const straightResult = classifyTask(straight);
    const curlyResult = classifyTask(curly);

    expect(straightResult.task).toBe(expectedTask);
    expect(curlyResult.task).toBe(expectedTask);
    expect(curlyResult.scores).toEqual(straightResult.scores);
  });

  it.each([
    ["What's the weather today?", 'research'],
    ["How's FORGE doing today?", 'general'],
    ['Fix the failing unit test in src/code/agent.ts', 'coding'],
  ] as const)('keeps %s in the expected class with either apostrophe', (straight, expectedTask) => {
    const curly = straight.replaceAll("'", '’');

    expect(classifyTask(straight).task).toBe(expectedTask);
    expect(classifyTask(curly).task).toBe(expectedTask);
    expect(classifyTask(curly).scores).toEqual(classifyTask(straight).scores);
  });
});
