import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('everyday words that are also code keywords', () => {
  it.each([
    'Please let me know what you would cook for dinner',
    'Please let me know; I can wait',
    'When should I return the shoes I bought?',
    'I will return it; then we can eat',
    'Where should we go for dinner?',
    'I want to go home and rest.',
    'Go home and rest',
    'I am done. Go to bed',
    'I await your reply',
    'Can we import coffee from Brazil?',
    'hello there',
  ])('classifies %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it.each([
    'let total = 0; total += price;',
    'let price: number = 5',
    'let count;',
    'const user = await getUser();',
    'await save(order);',
    'import numpy as np',
    'import os',
    "import ky from 'ky'",
    'from flask import Flask',
    'return x + 1;',
    'return total;',
    'Why does getUser return undefined?',
  ])('keeps the code %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });

  it.each([
    'How do I write a web server in Go?',
    'Explain goroutines in Go',
    'What is Go?',
  ])('keeps the Go language question %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });

  it('counts a rule once when several of its patterns match', () => {
    expect(classifyTask('Compare Go and Python').scores.coding).toBe(1.5);
  });

  it('keeps a release question as research', () => {
    expect(classifyTask('What is the latest TypeScript release this week?').task).toBe('research');
  });
});
