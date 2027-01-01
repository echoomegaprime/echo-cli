import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('everyday tests that a person or a car failed', () => {
  it.each([
    'I failed my driving test, how do I tell my parents?',
    'She failed her math test and will not talk to me.',
    'My car failed its emissions test.',
    'I failed a drug test at work, will I lose my job?',
    'He failed his eye test',
    'He failed the spelling test twice',
    'I failed the blood test and I am scared',
    'I failed my driving theory test',
    "She failed her driver's license test",
    'I crashed the car during my driving test',
    'I failed my driving test, when can I retake the test?',
    'I failed my driving test because I crashed during the test',
    'I failed my blood test, my kidney function is low',
  ])('classifies %s as general', (prompt) => {
    const result = classifyTask(prompt);
    expect(result.task).toBe('general');
    expect(result.scores.coding).toBe(0);
  });

  it.each([
    'There is an error when I run the test.',
    'CI failed after the last test was added.',
    'My commit failed the test on Windows.',
    'A failing test blocks my release.',
    'Fix the failing unit test in src/code/agent.ts.',
    'The build failed on the import step.',
    'Why does it crash when I import the module?',
    'CI failed on the math test',
    'There is an error in the math test module',
    'There is an error in the build after I failed my driving test',
    'I failed my driving test and the build crashed on import',
  ])('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });
});
