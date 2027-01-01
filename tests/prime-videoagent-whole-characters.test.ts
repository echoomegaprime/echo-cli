import { describe, expect, it } from 'vitest';
import { parseVideoRequest, planVideo, videoInstruction, type VideoCatalog } from '../src/prime/videoagent.js';

const catalog: VideoCatalog = {
  live: true,
  entries: [
    { id: 'echo.media.video_generate', description: 'video generation', health: 'green', tier: 1 },
    { id: 'echo.media.job_status', description: 'job status', health: 'green', tier: 1 },
    { id: 'echo.voice.speak', description: 'text to speech', health: 'green', tier: 1 },
  ],
  warnings: [],
};

function hasWholeCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (index + 1 >= value.length || value.charCodeAt(index + 1) < 0xdc00 || value.charCodeAt(index + 1) > 0xdfff) return false;
      index++;
    } else if (code >= 0xdc00 && code <= 0xdfff) return false;
  }
  return true;
}

function makePlan(brief: string, prompts: unknown[], inputName?: string, inputIds = ['input-1']) {
  const inputs = inputIds.map((id, index) => ({ id, kind: 'reference' as const, source: 'library' as const, ...(index === 0 && inputName ? { name: inputName } : {}) }));
  return planVideo(parseVideoRequest({ brief, prompts, inputs: inputIds }), inputs, catalog);
}

describe('video instruction truncation', () => {
  it('never leaves a half UTF-16 character in shortened prompts, voice-overs, briefs, or input names', () => {
    const emojiText = ('a'.repeat(97) + '😀').repeat(7);
    const brief = ('B'.repeat(97) + '🚀').repeat(40) + 'B'.repeat(40);
    const plan = makePlan(brief, Array.from({ length: 18 }, () => ({ prompt: emojiText, voiceover: emojiText })), 'a'.repeat(59) + '😀');
    const result = videoInstruction(plan);

    expect(result.instruction.length).toBeLessThanOrEqual(12000);
    expect(hasWholeCharacters(result.instruction)).toBe(true);
    expect(result.shortened).toEqual(Array.from({ length: 18 }, (_, index) => 'shot-' + (index + 1)));
    expect(plan.brief).toBe(brief);

    const briefPlan = makePlan(brief, Array.from({ length: 18 }, () => 'P'.repeat(1900)), undefined, Array.from({ length: 16 }, (_, index) => 'input-' + 'I'.repeat(115) + index));
    const briefResult = videoInstruction(briefPlan);
    expect(briefResult.briefShortened).toBe(true);
    expect(hasWholeCharacters(briefResult.instruction)).toBe(true);
    expect(briefPlan.brief).toBe(brief);
  });
});
