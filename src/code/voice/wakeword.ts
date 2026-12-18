/**
 * Fuzzy wake-phrase matcher — pure function, no audio, no I/O.
 *
 * Consumed by: the boardroom voice mode (Bob's spoken turn is only taken
 * after a wake match), the `echo-code voice wake-check` CLI, the echo.voice
 * SDK cap, and — by spec (docs/voice/WAKEWORD.md) — the HP Lyra hearing
 * stack, which consumes STT transcripts the same way.
 *
 * Algorithm (deterministic, explainable):
 *   1. Normalize: lowercase, strip punctuation, collapse whitespace.
 *   2. Slide a window over the first `searchTokens` tokens (the hearing
 *      stack's rule: a wake alias buried deep in background speech is not
 *      obeyed). Windows are compared as space-free concatenations so
 *      "hey lyra" matches whether STT emits one token or two.
 *   3. Score = Levenshtein similarity. If the phonetic keys are equal the
 *      score is raised to the CONFIRM band (never straight to accept):
 *      phonetic-only matches are exactly the false-accept risk, so they
 *      always require the confirmation chirp + a confirming follow-up.
 *   4. Action: score >= acceptAt (0.90) → "accept"; >= threshold (0.78,
 *      the Personality Forge conversation default) → "confirm";
 *      below → "reject".
 */

export interface WakeMatchOptions {
  phrases?: string[];
  /** Minimum score to count as a match at all. Default 0.78 (Forge default). */
  threshold?: number;
  /** Score at/above which no confirmation is needed. Default 0.90. */
  acceptAt?: number;
  /** Only search within the first N tokens. Default 6. */
  searchTokens?: number;
}

export interface WakeMatch {
  matched: boolean;
  action: 'accept' | 'confirm' | 'reject';
  phrase?: string;
  /** Best score 0..1 across all hypotheses/phrases/windows. */
  score: number;
  /** The hypothesis that produced the best score. */
  hypothesis?: string;
}

/** Wake phrases from the Personality Forge conversation defaults (verified
 *  live 2026-11-17: threshold 0.78, phrases convoai / echo convoai /
 *  echo speak / echo talk). */
export const FORGE_WAKE_PHRASES = ['convoai', 'echo convoai', 'echo speak', 'echo talk'];
/** Lyra's own wake phrases on the HP voice node. */
export const LYRA_WAKE_PHRASES = ['lyra', 'hey lyra', 'okay lyra', 'ok lyra'];
export const DEFAULT_WAKE_PHRASES = [...LYRA_WAKE_PHRASES, ...FORGE_WAKE_PHRASES];
export const DEFAULT_WAKE_THRESHOLD = 0.78;

export function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Compact phonetic key: fold common sound-alikes, drop vowels after the
 *  first letter, collapse repeats. "lira" and "lyra" share a key; that is
 *  the point — and why a phonetic-only match never auto-accepts. */
export function phoneticKey(text: string): string {
  let s = normalizeText(text).replace(/\s+/g, '');
  s = s.replace(/ph/g, 'f').replace(/gh/g, '').replace(/ck/g, 'k').replace(/qu/g, 'kw').replace(/x/g, 'ks').replace(/y/g, 'i');
  if (!s) return '';
  const first = s[0];
  const rest = s.slice(1).replace(/[aeiou]/g, '');
  return (first + rest).replace(/(.)\1+/g, '$1');
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

export function similarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  return max === 0 ? 1 : 1 - levenshtein(a, b) / max;
}

const CONFIRM_FLOOR = 0.85;

function scoreWindow(windowConcat: string, phraseConcat: string): number {
  let score = similarity(windowConcat, phraseConcat);
  if (score < CONFIRM_FLOOR && phoneticKey(windowConcat) === phoneticKey(phraseConcat) && phraseConcat.length >= 3) {
    score = CONFIRM_FLOOR;
  }
  return score;
}

function scoreHypothesis(tokens: string[], phraseTokens: string[], searchTokens: number): number {
  const phraseConcat = phraseTokens.join('');
  let best = 0;
  const limit = Math.min(tokens.length, searchTokens);
  for (let start = 0; start < limit; start++) {
    let concat = '';
    for (let k = 0; k < phraseTokens.length + 1 && start + k < tokens.length; k++) {
      concat += tokens[start + k];
      // A window must START inside the search zone; windows made only of
      // tokens past the zone are background speech, not a wake attempt.
      best = Math.max(best, scoreWindow(concat, phraseConcat));
      if (concat.length > phraseConcat.length + 3) break;
    }
  }
  return best;
}

/**
 * Match STT output against wake phrases. Accepts one transcript or an
 * n-best hypothesis list; the best-scoring hypothesis wins.
 */
export function matchWakePhrase(input: string | string[], opts: WakeMatchOptions = {}): WakeMatch {
  const phrases = (opts.phrases?.length ? opts.phrases : DEFAULT_WAKE_PHRASES).map(normalizeText).filter(Boolean);
  const threshold = opts.threshold ?? DEFAULT_WAKE_THRESHOLD;
  const acceptAt = opts.acceptAt ?? 0.90;
  const searchTokens = opts.searchTokens ?? 6;
  const hypotheses = (Array.isArray(input) ? input : [input]).filter(h => h && h.trim());
  let best: WakeMatch = { matched: false, action: 'reject', score: 0 };
  for (const hyp of hypotheses) {
    const tokens = normalizeText(hyp).split(' ').filter(Boolean);
    if (!tokens.length) continue;
    for (const phrase of phrases) {
      const score = scoreHypothesis(tokens, phrase.split(' '), searchTokens);
      if (score > best.score) {
        best = {
          matched: score >= threshold,
          action: score >= acceptAt ? 'accept' : score >= threshold ? 'confirm' : 'reject',
          phrase: score >= threshold ? phrase : undefined,
          score,
          hypothesis: hyp,
        };
      }
    }
  }
  return best;
}
