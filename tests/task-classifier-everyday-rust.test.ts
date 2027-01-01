import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('everyday uses of compile, exception and rust', () => {
  it.each([
    'How do I remove rust from my bike?',
    'There is rust on the garden chair',
    'Compile a list of birthday gifts',
    'Please compile a shopping list for dinner',
    'Can you make an exception for my guest?',
    'With the exception of Monday, I am free.',
  ])('classifies %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it.each([
    'How do I write a loop in Rust?',
    'Explain Rust ownership',
    'What is Rust?',
    'Why does my code not compile?',
    'How do I compile a C++ program?',
    'How do I catch an exception in Python?',
    'Why does this function throw an exception?',
  ])('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });
});
