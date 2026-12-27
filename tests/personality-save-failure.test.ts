import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PersonalityForge } from '../src/prime/personality.js';

function temporaryDirectory(): string {
  return mkdtempSync(join(tmpdir(), 'echo-personality-'));
}

describe('PersonalityForge failed persistence', () => {
  it('keeps the previous settings and selection when creating the settings folder fails', async () => {
    const root = temporaryDirectory();
    const blocker = join(root, 'blocked');
    const file = join(blocker, 'personality-settings.json');
    writeFileSync(blocker, 'not a folder');

    try {
      const forge = new PersonalityForge({ file });
      expect(() => forge.update({ enabled: false, pinned: 'bree' })).toThrow();
      expect(forge.settings()).toEqual({ enabled: true, pinned: null });
      expect((await forge.select({ prompt: 'tell me a joke' })).pinned).toBe(false);

      rmSync(blocker);
      expect(forge.update({ enabled: false, pinned: 'bree' })).toEqual({ enabled: false, pinned: 'bree' });
      expect(new PersonalityForge({ file }).settings()).toEqual({ enabled: false, pinned: 'bree' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps the previous settings when replacing the final settings file fails, then persists after recovery', async () => {
    const root = temporaryDirectory();
    const file = join(root, 'personality-settings.json');
    mkdirSync(file);

    try {
      const forge = new PersonalityForge({ file });
      expect(() => forge.update({ enabled: false })).toThrow();
      expect(forge.settings()).toEqual({ enabled: true, pinned: null });
      expect((await forge.select({ prompt: 'explain this error' })).pinned).toBe(false);

      rmSync(file, { recursive: true, force: true });
      expect(forge.update({ enabled: false })).toEqual({ enabled: false, pinned: null });
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ enabled: false, pinned: null });
      expect(existsSync(`${file}.tmp`)).toBe(false);
      expect(new PersonalityForge({ file }).settings()).toEqual({ enabled: false, pinned: null });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
