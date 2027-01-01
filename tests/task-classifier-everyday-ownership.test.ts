import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('everyday uses of ownership, lifetime, crate and trait', () => {
  it.each([
    'Does our club offer a lifetime membership program for families?',
    'Who has ownership of the farm, and who will write the letter?',
    'Please put the crate in the garage and write me a note',
    'Which personality trait helps people explain things calmly?',
    'Is a lifetime warranty part of the loyalty program?',
    'Who takes ownership of the door code?',
    'Is patience a trait of every language teacher?',
    'Put the crates in the van and compile a list of what is missing.',
    'Does the lifetime achievement video play in a loop?',
    'Write me a note if the crate by the program board is covered in rust',
    'How do I remove rust from my bike?',
    'There is rust on the garden chair',
  ])('classifies %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it.each([
    'Explain Rust ownership',
    'how does rust ownership work',
    'Explain the borrow checker error in my code',
    'What does the borrow checker do in this program?',
    'Explain ownership and the borrow checker',
    'Why does ownership move in this Rust function?',
    'Why does ownership move in a loop?',
    'How do lifetimes work in a Rust function?',
    'How do lifetimes work in a function?',
    'What does this lifetime mean in my code?',
    'What is a trait in a programming language?',
    'How do I add a crate to my rust program?',
    'How do I add a crate to my code?',
    'Which crate should I use to write a parser in rust?',
    'Why does this crate not compile?',
  ])('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });
});
