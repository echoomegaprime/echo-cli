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
  ])('keeps %s as long_context', (prompt) => {
    expect(classifyTask(prompt).task).toBe('long_context');
  });
});
