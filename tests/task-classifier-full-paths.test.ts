import { describe, expect, it } from 'vitest';
import { classifyTask } from '../src/code/task-classifier.js';

describe('source files given by their full path', () => {
  it.each([
    'Explain /srv/app/server.py',
    'Explain /server.py',
    '/srv/app/server.py',
    'Explain /srv/app/server.py.',
    'Explain /srv/next.js/server.py',
    'Explain ~/app/server.py',
    'Explain C:\\work\\app\\server.py',
    'Explain c:/work/app/server.py',
    'Explain "/srv/app/server.py"',
    'Explain `/srv/app/server.py`',
    'Explain "~/app/server.py"',
    'Explain `C:\\work\\app\\server.py`',
  ])('classifies %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });

  it.each([
    'Explain app/server.py',
    'Explain ./app/server.py',
    'Explain ../app/server.py',
    'Explain server.py',
    'Explain "app/server.py"',
  ])('keeps %s as coding', (prompt) => {
    expect(classifyTask(prompt).task).toBe('coding');
  });

  it.each([
    'Explain https://example.com/page.html',
    'Explain "https://example.com/docs/page.html"',
    'Explain /srv/app/notes.txt',
    'Explain ~/letters/letter.docx',
    'Explain C:\\work\\letters\\letter.docx',
    'Explain /srv/next.js/notes.txt',
    'Explain C:\\work\\next.js\\notes.txt',
    'Explain /srv/app/server.py.txt',
  ])('keeps %s as general', (prompt) => {
    expect(classifyTask(prompt).task).toBe('general');
  });

  it('counts the code path rule once for a full and a relative path together', () => {
    expect(classifyTask('Explain /srv/app/server.py and app/client.py').scores.coding).toBe(2);
  });
});
