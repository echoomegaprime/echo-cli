import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('the verb go is not a Go-language cue by itself', () => {
  it('does not treat a separate freshness cue as programming', () => {
    expect(classifyTask('We are in go mode today').scores.coding).toBe(0);
  });

  it.each([
    'I want to go to Paris',
    'Where should I go for dinner?',
    "Let's go for a walk",
    'How did the interview go?',
    'Did the meeting go well?',
    'Go ahead and tell me a story',
    'Are we ready for go-live?',
    'How do I count captured stones in go?',
    'Are there age limits for go-karts?',
    'We are in go mode',
    'Any pointers for go fish?',
    'Any pointers for go kart racing?',
    'Any pointers for go live tomorrow?',
    'Give me pointers on capturing stones in go.',
    'How many slices should I bring for go night?',
    'Any pointers for go lessons?',
    'Did the school go code red?',
    'What is go code blue?',
    'What does it mean when a hospital says go code blue?',
  ])('classifies %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it.each([
    'How do I read a file in Go?',
    'How do I sort a slice in go?',
    'Show me goroutines using go',
    'What is a go module?',
    'Explain go programming',
    'What is go code?',
    'How can I compile go code?',
    'How can I read a file in go?',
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
