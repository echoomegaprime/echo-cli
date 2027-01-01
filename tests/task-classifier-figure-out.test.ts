import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('the verb figure out and the noun figure', () => {
  it.each([
    'Help me figure out what to say in this toast',
    'Help me figure out what to do here',
    'Figure out the riddle below',
    'Help me figure this out',
    'Did you figure it out before coming here',
    'Can you figure that out from here',
  ])('classifies %s as general without a document score', (prompt) => {
    const result = classifyTask(prompt);
    expect(result.task).toBe('general');
    expect(result.scores.long_context).toBe(0);
  });

  it.each([
    'Help me figure out why this function throws',
    'Help me figure out why this build fails',
  ])('classifies %s as coding without a document score', (prompt) => {
    const result = classifyTask(prompt);
    expect(result.task).toBe('coding');
    expect(result.scores.long_context).toBe(0);
  });

  it.each([
    'What does the figure below show',
    'Explain the figure attached',
    'Figure 3 here is hard to read',
    'Is the figure out of date here',
  ])('keeps the noun in %s as long_context', (prompt) => {
    expect(classifyTask(prompt).task).toBe('long_context');
  });

  it.each([
    'Figure out what this screenshot shows',
    'Help me figure out the chart below',
    'Figure out the total in the attached pdf',
    'Can you figure out what the figure below means',
    'Help me figure this out, the photo is attached',
  ])('keeps %s as long_context because of its other cue', (prompt) => {
    expect(classifyTask(prompt).task).toBe('long_context');
  });
});
