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
    'What can make the liver function better?',
    'What should I wear to this function?',
    'Is this function room big enough?',
    'Can I use a function room for a wedding?',
    'Does cotton yarn build up static?',
    'How do I sew this patch on my jacket?',
    'Why is this patch of grass brown?',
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
    'Optimize this function',
    'Rewrite this function',
    'Simplify this function',
    'Rename this function',
    'Convert this function to async',
    'Add a parameter to this function',
    'Where is this function used?',
    'Where is this function defined?',
    'When does this function run?',
    'Where is the function defined?',
    'Write a small function that reverses a string',
    'Create a function for parsing dates',
    'How do I pass a function as an argument?',
    'What does the parseDate function do?',
    'What does the function parse_date do?',
    'Why does yarn build fail?',
    'Why does yarn test fail?',
    'Apply this patch',
    'Why does this patch fail to apply?',
    'Does this patch look right?',
    'Where is this patch applied?',
    'Write a patch for this issue',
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
