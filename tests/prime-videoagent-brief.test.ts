import { describe, expect, it } from 'vitest';
import { offlineCatalog, parseVideoRequest, planVideo, videoAgentDefinition, videoInstruction, type VideoCatalog } from '../src/prime/videoagent.js';

const catalog: VideoCatalog = {
  live: true,
  entries: [
    { id: 'echo.media.video_generate', description: 'video generation', health: 'green', tier: 1 },
    { id: 'echo.media.job_status', description: 'job status', health: 'green', tier: 1 },
    { id: 'echo.voice.speak', description: 'text to speech', health: 'green', tier: 1 },
  ],
  warnings: [],
};

function planned(brief: string, prompts: string[], inputIds: string[] = []) {
  const material = parseVideoRequest({ brief, prompts, inputs: inputIds });
  return planVideo(material, inputIds.map(id => ({ id, kind: 'reference' as const, source: 'library' as const })), catalog);
}

describe('video agent brief instructions', () => {
  it('keeps an accepted brief intact when short prompts fit', () => {
    const brief = 'Opening requirement.   Closing requirement must remain visible.' + 'B'.repeat(1450);
    const plan = planned(brief, ['A short shot prompt']);
    const result = videoInstruction(plan);

    expect(result.instruction).toContain(brief.replace(/\s+/g, ' '));
    expect(result.shortened).toEqual([]);
    videoAgentDefinition(plan);
    expect(plan.warnings.some(warning => /brief/i.test(warning))).toBe(false);
  });

  it('shortens shots before a roughly 3000-character brief', () => {
    const brief = 'The closing requirement must remain visible. ' + 'B'.repeat(2950);
    const plan = planned(brief, Array.from({ length: 18 }, () => 'P'.repeat(1900)));
    const result = videoInstruction(plan);

    expect(result.instruction.length).toBeLessThanOrEqual(12000);
    expect(result.instruction).toContain(brief.replace(/\s+/g, ' '));
    expect(result.shortened).toEqual(Array.from({ length: 18 }, (_, index) => 'shot-' + (index + 1)));
    expect(result.instruction.match(/^shot-\d+ \(/gm)).toHaveLength(18);
  });

  it('shortens only the instruction copy of an overfull brief and keeps the storyboard tail', () => {
    const brief = 'B'.repeat(4000);
    const inputIds = Array.from({ length: 16 }, (_, index) => 'input-' + 'I'.repeat(115) + index);
    const plan = planned(brief, Array.from({ length: 18 }, () => 'P'.repeat(1900)), inputIds);
    const result = videoAgentDefinition(plan);

    expect(plan.brief).toBe(brief);
    expect(result.instruction.length).toBeLessThanOrEqual(12000);
    expect(result.instruction.match(/^shot-\d+ \(/gm)).toHaveLength(18);
    expect(result.instruction).toContain('QC:');
    expect(result.instruction).toContain('Deliver:');
    expect(plan.warnings.some(warning => /brief/i.test(warning))).toBe(true);
  });

  it('still exposes the brief regression with an offline plan without changing the stored brief', () => {
    const brief = 'Keep the closing instruction.' + 'B'.repeat(1500);
    const plan = planVideo(parseVideoRequest({ brief, prompts: ['Short prompt'] }), [], offlineCatalog('offline'));

    expect(plan.brief).toBe(brief);
  });
});
