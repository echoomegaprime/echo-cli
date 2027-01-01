import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('docs and weather report as web questions and as texts', () => {
  it.each([
    'What do the docs say about rate limits?',
    'What do the docs say about pagination?',
    'What does the documentation say about rate limits?',
    'What is the weather report for Midland?',
    "What's the weather report for Denver?",
    'What’s the weather report for Denver?',
    'What is the weather report?',
  ])('classifies %s as research without a document score', (prompt) => {
    const result = classifyTask(prompt);
    expect(result.task).toBe('research');
    expect(result.scores.long_context).toBe(0);
  });

  it.each([
    'What do the attached docs say about rate limits?',
    'What do these documents say about the election?',
    'What does this report say about the weather forecast?',
    'What does the contract say about notice periods?',
    'Read the attached weather report',
    'What is the weather report about?',
    'What do the docs say about rate limits? They are attached.',
    'I uploaded two files. What do the docs say about rate limits?',
    'What do the docs say about the contract?',
  ])('keeps the question about a given text in %s as long_context', (prompt) => {
    expect(classifyTask(prompt).task).toBe('long_context');
  });

  it.each([
    'Summarize the report',
    'Summarize the weather report',
    'Summarize the docs',
    'List the dates in the docs',
    'Who wrote the attached paper?',
    'Who wrote the NFL draft report?',
  ])('keeps %s as long_context', (prompt) => {
    expect(classifyTask(prompt).task).toBe('long_context');
  });
});
