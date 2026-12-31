import { describe, expect, it } from 'vitest';
import { VideoAgentError, parseVideoRequest } from '../src/prime/videoagent.js';

// Synthetic values, put together here so that no complete credential shape is in the source.
const live = 'sk_' + 'live_';
const test = 'sk_' + 'test_';
const slack = (letter: string) => 'xox' + letter + '-';
const finePrefix = 'github_' + 'pat_';
const keyBlock = (kind: string) => {
  const [begin, end] = ['BEGIN', 'END'].map(word => `-----${word} ${kind}-----`);
  return [begin, 'FAKEKEYBODY', end].join('\n');
};
const credentials = [
  ['a GitHub fine-grained token', finePrefix + 'a1'.repeat(11) + '_' + 'b'.repeat(59)],
  ['a longer GitHub fine-grained token', finePrefix + 'a1'.repeat(11) + '_' + 'b'.repeat(70)],
  ['a live Stripe key', live + 'a1'.repeat(8)],
  ['a test Stripe key', test + 'B2'.repeat(12)],
  ...[...'abopsr'].map(letter => [`a Slack ${letter} token`, slack(letter) + 'd4-e5-f6-g']),
  ...['PRIVATE KEY', 'RSA PRIVATE KEY', 'OPENSSH PRIVATE KEY', 'PGP PRIVATE KEY BLOCK']
    .map(kind => [`a block of the kind ${kind}`, keyBlock(kind)]),
  ['an sk- key', 'sk-' + 'x'.repeat(16)],
  ['a short GitHub token', 'ghp_' + 'd'.repeat(36)],
];
const places: [string, (text: string) => unknown][] = [
  ['the brief', text => ({ brief: text, prompts: ['A calm lake'] })],
  ['a plain prompt', text => ({ brief: 'A lake', prompts: ['A calm lake', text] })],
  ['a voice-over', text => ({
    brief: 'A lake', prompts: [{ prompt: 'A calm lake', voiceover: text }],
  })],
  ['a storyboard shot', text => ({ brief: 'A lake', shots: [{ prompt: text, duration_s: 4 }] })],
];

function refusal(request: unknown): unknown {
  try {
    parseVideoRequest(request);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('credentials in a video request', () => {
  describe.each(credentials)('%s', (_name, credential) => {
    it.each(places)('is refused in %s', (_place, request) => {
      for (const text of [credential, `Show ${credential} on screen`]) {
        const error = refusal(request(text));
        expect(error).toBeInstanceOf(VideoAgentError);
        expect((error as VideoAgentError).status).toBe(400);
        expect((error as VideoAgentError).message).toMatch(/Refusing credentials/);
        expect((error as VideoAgentError).message).not.toContain(credential);
        expect((error as VideoAgentError).message).not.toContain('FAKEKEYBODY');
      }
    });
  });

  it('refuses a token directly after an escaped line break', () => {
    for (const token of [live + 'a1'.repeat(8), slack('b') + '1'.repeat(10)]) {
      const error = refusal({ brief: 'first\\n' + token, prompts: ['A calm lake'] });
      expect(error).toBeInstanceOf(VideoAgentError);
    }
  });

  it.each([
    'Explain why a private key must stay private.',
    'A Stripe checkout, then a Slack message arrives.',
    `Stripe keys begin with ${live} and Slack tokens with ${slack('b')} here.`,
    `Show the identifier ta${test}configurationloader on a screen.`,
    `The value ${live}${'a'.repeat(15)} is too short.`,
    `The value ${slack('b')}${'1'.repeat(9)} is too short.`,
    `The value ${finePrefix}${'a'.repeat(22)}_${'b'.repeat(58)} is too short.`,
  ])('accepts ordinary text unchanged: %s', text => {
    const plan = parseVideoRequest({ brief: text, prompts: [text, { prompt: text, voiceover: text }] });
    expect(plan.brief).toBe(text);
    expect(plan.shots.map(shot => shot.prompt)).toEqual([text, text]);
    expect(plan.shots[1]?.voiceover).toBe(text);

    const edited = parseVideoRequest({ brief: text, shots: [{ prompt: text, duration_s: 4 }] });
    expect(edited.brief).toBe(text);
    expect(edited.shots.map(shot => shot.prompt)).toEqual([text]);
  });
});
