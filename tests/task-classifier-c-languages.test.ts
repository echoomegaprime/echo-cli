import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('C++ and C# classification', () => {
  it.each([
    'Explain how templates work in C++',
    'What are delegates in C#?',
    'C++',
    'c# basics',
    'Tell me about C++, please',
    'What is C# (modern)?',
  ])('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });

  it.each([
    'Explain how classes work in Java',
    'How does Python handle decorators?',
  ])('keeps %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });

  it.each([
    'hello there',
    'How is FORGE doing today?',
    'Which fruit has the most vitamin C?',
  ])('keeps %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it.each([
    'What is the latest TypeScript release this week?',
    'What is the latest C++ standard?',
  ])('keeps %s as research', (prompt) => {
    expect(classifyTask(prompt).task).toBe('research');
  });
});
