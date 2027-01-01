import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

/** Every statement is also checked without its full stop. */
const withAndWithoutStop = (prompts: string[]) =>
  prompts.flatMap(prompt => prompt.endsWith('.') ? [prompt, prompt.slice(0, -1)] : [prompt]);

describe('everyday uses of cargo, variable and lint', () => {
  it.each(withAndWithoutStop([
    'What is the cargo capacity of a Boeing 747?',
    'Do cargo pants look good with boots?',
    'The cargo ship arrived at the port.',
    'Does cargo build up at the port?',
    'How much does the cargo add to the weight?',
    'Does the cargo need a customs code?',
    'Should I take a variable rate mortgage?',
    'Expect variable winds on the lake.',
    'My income is variable and my hours change.',
    'Is a variable speed drill worth it?',
    'Define a variable cost.',
    'Which variable should I change in my experiment?',
    'How do I get lint off a black sweater?',
    'How often should I clean the dryer lint trap?',
    'There is lint all over the couch.',
    'How do I fix the lint trap on my dryer?',
    'My dryer has lint problems.',
  ]))('classifies %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it.each(withAndWithoutStop([
    'Run cargo build in release mode.',
    'Why does cargo test fail on Windows?',
    'What does cargo check do?',
    'Install the package with cargo.',
    'Run cargo check.',
    'How do I install ripgrep with cargo?',
    'What is a variable in programming?',
    'How do I declare a variable in JavaScript?',
    'Rename this variable to userCount.',
    'Set an environment variable on Windows.',
    'Why is this variable undefined?',
    'What does this variable do?',
    'What is a variable?',
    'Store the result in a variable.',
    'Fix the lint errors in my project.',
    'Run the linter before you commit.',
    'Add linting to the project.',
    'Why does npm run lint fail?',
    'Fix the lint.',
    'Lint this file.',
    'Does the code pass lint?',
  ]))('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });

  it('counts a rule once when several of its patterns match', () => {
    expect(classifyTask('Compare Go and Python').scores.coding).toBe(1.5);
    expect(classifyTask('Rename this variable in Python').scores.coding).toBe(1.5);
  });
});
