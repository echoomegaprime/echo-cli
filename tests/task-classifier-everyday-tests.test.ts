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
    'I failed my driving test. I crashed during the test.',
    'She failed her math test. She says she failed the test because of me.',
    'I failed the test. It was my driving test.',
    'I failed my driving test. Can I run the test again?',
    'I failed my blood test and my kidneys are failing to function',
    'I failed my drug test and I deploy next week',
    'I failed my mathematics test',
    'He failed his physics test',
    'I failed a drug and alcohol test at work',
    'I failed my driving skills test',
    'I failed the driving knowledge test',
    'She failed her eyesight test',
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
    'CI is failing on the math test',
    'The pipeline has failed on the math test',
    'The math test fails in CI',
    'There is an error in the math module test',
    'In my driving test app there is an error when I run the test',
    'My driving test app fails to compile',
    'It crashes when I import the math test data',
  ])('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });
});
