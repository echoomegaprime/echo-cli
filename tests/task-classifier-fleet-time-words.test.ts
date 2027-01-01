import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

const NAMES = ['fleet', 'cluster', 'nodes', 'gate', 'tunnel', 'services', 'backups'];
const TIMES = ['today', 'right now', 'tonight', 'this morning'];

describe('fleet status questions with a time word', () => {
  it.each(NAMES)('classes questions about the %s as general', (name) => {
    for (const start of ['How is', 'How are', "How's", 'How’s']) {
      for (const owner of ['the', 'our', 'my']) {
        for (const time of TIMES) {
          const prompt = `${start} ${owner} ${name} doing ${time}?`;
          for (const text of [prompt, prompt.toLowerCase(), prompt.toUpperCase()]) {
            expect(classifyTask(text).task, text).toBe('general');
          }
        }
      }
    }
  });

  it.each([
    'How is the fleet today',
    'How are our backups looking this morning',
    'How are the backups on the new storage server in the cellar running tonight?',
    'How are the backups on node1.local doing right now?',
    'How are the nodes doing?',
    'How is FORGE doing today?',
  ])('classes %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it('is confident enough to need no second opinion', () => {
    const result = classifyTask('How is the fleet doing today');
    expect(result.confidence).toBeGreaterThanOrEqual(0.6);
    expect(result.reasons).toContain('general: fleet today');
  });

  it.each([
    'What is the latest news today',
    'What is the weather forecast for today',
    "How's the weather today",
    'What is the latest TypeScript release this week',
    'How is the services sector doing today?',
    'How is the fleet doing in the news today?',
    'How is the fleet doing? What is the latest TypeScript release today?',
  ])('keeps %s as research', (prompt) => {
    expect(classifyTask(prompt).task).toBe('research');
  });

  it.each([
    'Fix the failing unit test in src/code/agent.ts',
    'How is the gate built right now? Refactor src/code/gate.ts',
    'How is the gate doing today? TypeError: x is undefined',
  ])('keeps %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });
});
