import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('the word this after a media word', () => {
  it.each([
    ['Which video game should I play this weekend?', 'general'],
    ['I have a job presentation this Friday and need a confidence boost', 'general'],
    ['My band wants to shoot a music video this summer', 'general'],
    ['Where can I see a presentation about birds this weekend?', 'general'],
    ['What should I wear for a family picture this Saturday?', 'general'],
    ['Ideas for a birthday video this December', 'general'],
    ['Is there a place to print a photo in this town?', 'general'],
    ['My presentation is this coming Friday', 'general'],
    ['Should I film a video this May?', 'general'],
    ['Can I take a photo in this museum?', 'general'],
    ['Is there a photo studio in this area?', 'general'],
    ['Is this video game on sale this weekend?', 'general'],
    ['Which video game should I play this long weekend?', 'general'],
    ['Should I film a video this three-day weekend?', 'general'],
    ['I have a presentation this spring about birds', 'general'],
    ['I have a presentation this May about birds', 'general'],
    ['Should I make a video this fall or wait until winter?', 'general'],
    ['Should I make a video this May or wait until winter?', 'general'],
    ['Which video game comes out this fall on Switch?', 'general'],
    ['My presentation is this fall in Dallas', 'general'],
    ['Can I take a photo in this church?', 'general'],
    ['Can I shoot a video at this beach?', 'general'],
    ['I want to take a photo, does this museum allow flash?', 'general'],
    ['I want to film a video, is this park open on Sunday?', 'general'],
    ['Which video game sells best this month?', 'research'],
  ])('classifies %s as %s without a media score', (prompt, task) => {
    const result = classifyTask(prompt);
    expect(result.task).toBe(task);
    expect(result.scores.long_context).toBe(0);
  });

  it.each([
    'What is in this image?',
    'Describe this photo',
    'Summarize the video attached here',
    'The chart below shows our sales, what stands out?',
    'Explain the diagram in this picture',
    'I have a photo here, what plant is it?',
    'Is the video uploaded this morning too dark?',
    'What does this chart say about sales this month?',
    'Where was this picture taken this summer?',
    'In the photo, what is this place?',
    'The chart looks odd, this may be wrong',
    'In the chart, does this fall within the normal range?',
    'In the chart, does this fall in the normal range?',
    'In the chart, is this fall in sales normal?',
    'In the photo, this spring looks broken',
    'The chart looks odd, this may or may not be wrong',
    "In the photo, what's this place?",
    'From the picture, can you identify this place?',
    'In the photo, does this building look safe?',
    'I took a photo of this church, how old is it?',
  ])('keeps %s as long_context', (prompt) => {
    expect(classifyTask(prompt).task).toBe('long_context');
  });
});
