import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

const curl = (text: string): string => text.replaceAll("'", '’');

describe('own operations and conversation with a curly apostrophe', () => {
  it.each([
    ["What happened to last night's backup", 2, 3],
    ["What happened to this morning's release", 2, 3],
    ["How did this morning's deploy go", 2, 3],
    ["What happened during last night's migration", 0, 3],
    ["Let's talk about the garden", 0, 1],
  ] as const)('classes %s as general with either apostrophe', (straight, research, general) => {
    const scores = { coding: 0, long_context: 0, research, general };

    for (const prompt of [straight, curl(straight)]) {
      expect(classifyTask(prompt).task).toBe('general');
      expect(classifyTask(prompt).scores).toEqual(scores);
    }
  });

  it.each([
    ["What happened in last night's election", 'research'],
    ["What's the weather today", 'research'],
    ['Fix the failing unit test in src/code/agent.ts', 'coding'],
  ] as const)('keeps %s in its class with either apostrophe', (straight, expectedTask) => {
    expect(classifyTask(straight).task).toBe(expectedTask);
    expect(classifyTask(curl(straight)).task).toBe(expectedTask);
    expect(classifyTask(curl(straight)).scores).toEqual(classifyTask(straight).scores);
  });

  it.each([
    'deploy', 'deployment', 'build', 'gate', 'tunnel', 'service', 'nodes', 'job', 'runs',
    'backups', 'sync', 'migration', 'restart', 'cutover', 'release', 'rollout', 'canary',
  ])('still scores the status of our %s as an own operation', (operation) => {
    expect(classifyTask(`Status of our ${operation}`).scores.general).toBe(3);
  });

  it.each([
    'What do you think of jazz', 'Can you sing', 'Should I repaint the fence',
    'Plan our trip', 'Suggest a hobby', 'Brainstorm party themes',
  ])('still scores %s as conversation', (prompt) => {
    expect(classifyTask(prompt).scores.general).toBe(1);
  });
});
