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
    'This method calls for two cups of rice',
    "The recipe's method calls for slow simmering",
    'Does this method call for fresh basil?',
    'The method returns the dough to the fridge',
    'Write the method for this rice recipe',
    'What do you call the method from that cooking show?',
    'Class tomorrow: bring a yoga mat',
    'How do I create a class for beginners at the yoga studio?',
    'Can the teacher extend a class by ten minutes?',
    'Did Mrs Swift call about dinner?',
    'The Swift family is coming over on Saturday',
    'Did Swift play well at the concert?',
    'Is she in love with Swift?',
    'What is the SWIFT code of the bank?',
    'They left in swift, silent steps',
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
    'Create a class for a bank account',
    'What does this class do?',
    'How do I add a method to a class?',
    'How do I extend a class?',
    'How do I chain method calls?',
    'Why is it bad when a method returns null?',
    'React state is not updating',
    'React is not rendering the list',
    'React vs Angular',
    'Swift closures explained',
    'What is Swift?',
    'In Swift, how do I unwrap a value?',
    'Can you build an app with Swift?',
  ])('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });
});
