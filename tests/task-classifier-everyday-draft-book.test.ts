import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('draft and book as everyday words and as texts', () => {
  it.each([
    ['Who won the NFL draft?', 'research'],
    ['When does the NBA draft start?', 'research'],
    ['Where is the nearest book store?', 'research'],
    ['When does the book signing start?', 'research'],
    ['What time does the book club meet?', 'general'],
    ['Is the book shop open on Sundays?', 'general'],
    ['How does the draft lottery work?', 'general'],
  ])('classifies %s as %s without a document score', (prompt, task) => {
    const result = classifyTask(prompt);
    expect(result.task).toBe(task);
    expect(result.scores.long_context).toBe(0);
  });

  it.each([
    'Review the draft and list its weak points',
    'Check the second draft for mistakes',
    'Who is named in the draft contract?',
    'Read the book and list the main characters',
    'What does the contract say about notice periods?',
    'Who wrote the attached paper?',
    'Who wrote the NFL draft report?',
    'Check the book club report for mistakes',
    'Check a 40-page contract for mistakes',
    'List the names in the log files',
    'List the dates in the slide deck',
  ])('keeps %s as long_context', (prompt) => {
    expect(classifyTask(prompt).task).toBe('long_context');
  });
});
