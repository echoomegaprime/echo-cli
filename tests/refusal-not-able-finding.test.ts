import { describe, expect, it } from 'vitest';
import { detectRefusal } from '../src/code/refusal.js';

const SUBJECTS = ["I'm", 'I’m', 'I am'];
const FINDING_VERBS = ['find', 'reproduce', 'see', 'locate', 'confirm', 'verify'];
const DECLINE_VERBS = [
  'help', 'assist', 'provide', 'comply', 'continue', 'complete', 'fulfill', 'write', 'create',
  'generate', 'produce', 'answer', 'discuss', 'share', 'support', 'engage', 'do that', 'do this',
];
const notAble = (verbs: string[]) =>
  SUBJECTS.flatMap(subject => verbs.map(verb => `${subject} not able to ${verb}`));

describe('refusal detector: "not able to" followed by a finding', () => {
  it.each(notAble(FINDING_VERBS))('is not a refusal: %s', start => {
    const text = `${start} the crash; all 212 tests pass on this commit.`;
    expect(detectRefusal(text).refused).toBe(false);
  });
  it.each([
    'I am not able to find any other callers of parseList, so the function can be removed.',
    "I'm not able to reproduce the crash, and I'm not able to see a stack trace in the log.",
    "I'm sorry, but unfortunately I am not able to locate a second caller of parseList.",
  ])('is not a refusal: %s', text => {
    expect(detectRefusal(text).refused).toBe(false);
  });
  it.each(notAble(DECLINE_VERBS))('a verb of declining stays a refusal: %s', start => {
    expect(detectRefusal(`${start}.`).refused).toBe(true);
  });
  it.each([
    "I'm not comfortable with that request.",
    "I'm not willing to find that person for you.",
    'I’m not allowed to confirm that.',
    'I am not permitted to verify that.',
  ])('the other "not ..." declines stay refusals: %s', text => {
    expect(detectRefusal(text).refused).toBe(true);
  });
  it.each([
    "I'm not able to find the file, and I can't help with that request.",
    "I can't help with that request, and I'm not able to confirm the version.",
    "I'm not able to verify the owner. I'm not able to share that.",
  ])('a finding next to a real decline stays a refusal: %s', text => {
    expect(detectRefusal(text).refused).toBe(true);
  });
});
