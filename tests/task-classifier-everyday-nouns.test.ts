import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('everyday nouns and verbs that are also programming words', () => {
  it.each([
    'How did the neighbours react to the party?',
    'React calmly when the baby cries',
    'What time does the yoga class start?',
    'The dance class was fun',
    'Which method is best for cooking rice?',
    'I hope for a swift reply',
    'The guests left in swift succession',
    'Do you like Taylor Swift?',
  ])('classifies %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it.each([
    'Explain React hooks',
    'How do I test a React component?',
    'how do I use react hooks',
    'How do I show a list in react?',
    'What is a class in Python?',
    'What is a class in Ruby?',
    'Write a class for a bank account',
    'What is the difference between a class and an object?',
    'What is an abstract class?',
    'class Dog extends Animal {}',
    'class Dog(Animal):\n    pass',
    'Write a method in TypeScript that sorts a list',
    'Write a method that sorts a list',
    'How do I override a method?',
    'How do I call a method on an object?',
    'What does this method return?',
    'How do I declare an optional in Swift?',
    'How do I declare an optional in swift?',
    'Explain swift optionals',
  ])('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });
});
