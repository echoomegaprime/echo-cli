import { describe, expect, it } from 'vitest';
import { offlineCatalog, parseVideoRequest, planVideo } from '../src/prime/videoagent.js';

const AGENT_NAME = /^video-(?=.{1,40}$)[a-z0-9-]*[a-z0-9]$/;
const TEXTS = [
  '灯台の朝', '灯台の夜', '海边的早晨', '海边的夜晚', 'Утро на маяке', 'Вечер на маяке',
  'صباح المنارة', 'مساء المنارة', '등대의 아침', 'प्रकाशस्तंभ', '٢٠٢٥', 'мой', 'мои', 'море', 'МОРЕ',
  'маяк'.repeat(15),
];

function plan(brief: string, name?: string) {
  const request = { brief, prompts: ['Wide shot'], ...(name === undefined ? {} : { name }) };
  return planVideo(parseVideoRequest(request), [], offlineCatalog('test'));
}

function editedPlan(brief: string, name?: string) {
  const shots = [{ prompt: 'Close shot', duration_s: 8 }];
  const storyboard = { brief, shots, ...(name === undefined ? {} : { name }) };
  return planVideo(parseVideoRequest(storyboard), [], offlineCatalog('test'));
}

describe('video agent names for text in a non-Latin script', () => {
  it('gives different briefs different valid names and keeps the brief', () => {
    const plans = TEXTS.map(text => plan(text));
    expect(new Set(plans.map(p => p.name)).size).toBe(TEXTS.length);
    for (const p of plans) expect(p.name).toMatch(AGENT_NAME);
    expect(plans.map(p => p.brief)).toEqual(TEXTS);
  });

  it('gives different typed names different valid agent names for the same brief', () => {
    const names = TEXTS.map(text => plan('Lighthouse teaser', text).name);
    expect(new Set(names).size).toBe(TEXTS.length);
    for (const name of names) expect(name).toMatch(AGENT_NAME);
  });

  it('gives the same text the same name on every call and for an edited storyboard', () => {
    for (const text of TEXTS) {
      expect(plan(text).name).toBe(plan(text).name);
      expect(editedPlan(text).name).toBe(plan(text).name);
      expect(editedPlan('海', text).name).toBe(plan('海', text).name);
      expect(plan(text.normalize('NFD')).name).toBe(plan(text.normalize('NFC')).name);
    }
  });

  it('keeps the name of any text with a Latin letter or digit', () => {
    const kept = [
      ['Lighthouse teaser', 'video-lighthouse-teaser'],
      ['Launch Teaser!', 'video-launch-teaser'],
      ['Café tour', 'video-cafe-tour'],
      ['東京 Tour 2025', 'video-tour-2025'],
    ] as const;
    for (const [text, name] of kept) {
      expect(plan(text).name).toBe(name);
      expect(plan('海', text).name).toBe(name);
    }
  });

  it('still names a text without any letter or digit', () => {
    expect(plan('!?…').name).toBe('video-untitled');
    expect(plan('海', '。。。').name).toBe('video-untitled');
  });
});
