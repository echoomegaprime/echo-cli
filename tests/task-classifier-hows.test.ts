import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('status questions with how is and how is contracted', () => {
  it.each([
    "How's FORGE doing today?",
    "How's QUENCH looking right now?",
    "How's ANVIL holding up this morning?",
    "How’s FORGE doing today?",
    "how's quench looking right now?",
    "how’s anvil holding up this morning?",
    'How is FORGE doing today?',
    'How are the nodes doing?',
  ])('classifies %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it.each([
    "How's the weather today?",
    'What is the latest TypeScript release this week?',
  ])('keeps %s as research', (prompt) => {
    expect(classifyTask(prompt).task).toBe('research');
  });

  it('keeps coding requests as coding', () => {
    expect(classifyTask('Fix the failing unit test in src/code/agent.ts').task).toBe('coding');
  });
});
