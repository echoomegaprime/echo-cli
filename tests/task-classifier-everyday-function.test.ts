import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('everyday uses of function, yarn, patch and digest', () => {
  it.each([
    'What is the function of the liver?',
    'Explain the function of the kidneys',
    'How does the liver function?',
    'Does kidney function return to normal after an infection?',
    'Is the function room free on Saturday?',
    'Which yarn should I use for a baby blanket?',
    'Will my yarn run out before the scarf is done?',
    'How do I wrap a package with yarn?',
    'How do I patch a hole in my jeans?',
    'Where do I apply a nicotine patch?',
    'Which foods are easy to digest?',
    'Can a baby digest milk?',
  ])('classifies %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it.each([
    'What does this function return?',
    'Write a function that sorts a list',
    'What is a function in Python?',
    'What is a function?',
    'Explain this function',
    'Explain arrow functions',
    'How do I call a function from another file?',
    'Why is my function slow?',
    'function add(a, b) {}',
    'How do I add a package with yarn?',
    'How do I install yarn?',
    'Run yarn build',
    'Review this patch',
    'What does this patch do?',
    'How do I create a patch file?',
  ])('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });

  it.each([
    'Give me a digest of this report',
    'Write a short digest of my notes',
    'Digest these notes',
    'Compare these two contracts',
    'Extract the key dates',
  ])('classifies %s as long_context', (prompt) => {
    expect(classifyTask(prompt).task).toBe('long_context');
  });

  it('counts a rule once when several of its patterns match', () => {
    expect(classifyTask('Explain this function in Python').scores.coding).toBe(1.5);
    expect(classifyTask('Write a short digest of my notes').scores.long_context).toBe(2);
  });
});
