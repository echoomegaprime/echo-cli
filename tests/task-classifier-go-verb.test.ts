import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('the verb go is not a Go-language cue by itself', () => {
  it.each([
    'I want to go to Paris',
    'Where should I go for dinner?',
    "Let's go for a walk",
    'How did the interview go?',
    'Did the meeting go well?',
    'Go ahead and tell me a story',
  ])('classifies %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it.each([
    'How do I read a file in Go?',
    'How do I sort a slice in go?',
    'How do I sort a slice in golang?',
    'Write a function in Go that reverses a string',
    'Fix the bug in cmd/main.go',
    'How do I read a file in Python?',
    'How do I read a file in Rust?',
    'Fix the failing unit test before we go live',
  ])('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });
});
