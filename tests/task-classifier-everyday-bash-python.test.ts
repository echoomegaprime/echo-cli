import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('everyday uses of bash, dependency, python and Java', () => {
  it.each([
    'Help me plan a birthday bash for Saturday',
    'Where can I hold a retirement bash for forty guests?',
    'Which cake should I bring to the bash on Friday?',
    'Is alcohol dependency treatable?',
    'What are the signs of nicotine dependency?',
    'Am I developing a dependency on prescription painkillers?',
    'What does a ball python eat?',
    'How long does a pet python live?',
    'How often does a python eat?',
    'Which volcanoes are on the island of Java?',
    'Tell me about the volcanoes of Java island',
    'Is a trip to Java expensive?',
  ])('classifies %s as general', (prompt) => {
    const result = classifyTask(prompt);
    expect(result.task).toBe('general');
    expect(result.scores.coding).toBe(0);
  });

  it.each([
    'How do I write a loop in bash?',
    'Write a bash script that renames files',
    'Write a bash for loop',
    'Write a birthday bash script',
    'Explain dependency injection',
    'How do I fix a circular dependency?',
    'How do I add a dependency to my project?',
    'Add a dependency on lodash',
    'how do i sort a list in python',
    'What is Python?',
    'Why does Python eat so much memory?',
    'How do I make a Python snake game?',
    'Help with my pet Python project',
    'What is Java?',
    'what is java',
    'Is Java faster than Python?',
    'Explain dependency injection in Java',
    'Model the island of Java in Java',
  ])('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });

  it('counts the code noun rule once when several of its patterns match', () => {
    expect(classifyTask('Compare Go and Python').scores.coding).toBe(1.5);
    expect(classifyTask('Is Java faster than Python?').scores.coding).toBe(1.5);
  });
});
