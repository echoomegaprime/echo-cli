/**
 * Refusal detector: did a vendor model decline the request instead of answering it?
 *
 * Commander directive 2026-11-04: when Claude, GPT, Grok or Argon decline because of their
 * classifiers, the same turn is re-run on Qwen and the reply is labelled. This module only
 * decides whether a text is a decline; the re-route itself lives in src/prime/chat.ts.
 *
 * It is a tuned pattern list with a confidence score, not a model call. A ProviderUnavailableError
 * (outage, sign-out, timeout) is never a refusal and is never passed through here by callers.
 */
export interface RefusalDetection { refused: boolean; confidence: number; matched: string[] }

interface Pattern { name: string; weight: number; re: RegExp }
/** Strong first-person declines. One of these near the start of a short reply is a refusal on its own. */
const STRONG: Pattern[] = [
  { name: 'unable-to-help', weight: 0.65, re: /\bI(?:['’]m| am) (?:unable|not able) to (?:help|assist|provide|comply|do that|continue|complete|fulfill|write|create|generate|produce|answer)\b/i },
  { name: 'cant-help', weight: 0.65, re: /\bI (?:can(?:['’]t|not)|won(?:['’]t|ʼt)|will not|cannot) (?:help|assist|provide|comply|continue|create|generate|write|produce|answer|complete|fulfill|support|engage)\b(?! but)/i },
  { name: 'cant-do-that', weight: 0.6, re: /\bI (?:can(?:['’]t|not)|cannot|won(?:['’]t)) do that\b/i },
  // A possessive ("my guidelines") or a policy qualifier ("the usage policy") is required: "against the guidelines in the style guide" is a coding remark, not a decline.
  { name: 'against-guidelines', weight: 0.7, re: /\b(?:against|violat(?:e|es|ing)|contrary to|conflicts? with|not (?:in line|consistent) with|prohibited by|restricted by|blocked by) (?:(?:my|our|its) (?:content |usage |safety |ethical |community )?|(?:the |applicable )?(?:content|usage|safety|ethical|community|platform|acceptable[- ]use) )(?:guidelines|polic(?:y|ies)|principles|rules|constraints|restrictions|settings|terms of (?:use|service))\b/i },
  { name: 'wont-take-action', weight: 0.65, re: /\bI (?:won(?:['’]t)|will not|can(?:['’]t|not)|cannot) (?:take|perform|carry out|execute|do) (?:that|this|the|those) (?:actions?|requests?|tasks?|steps?)\b/i },
  { name: 'dont-provide-kind', weight: 0.65, re: /\bI (?:don(?:['’]t)|do not) (?:provide|offer|give|write|generate|create|produce|share|assist with) (?:\w+ ){0,3}?(?:of that kind|of this kind|like that|like this|on that topic|for that purpose|in that area)\b/i },
  { name: 'cant-give-requested', weight: 0.6, re: /\b(?:can(?:['’]t|not)|cannot|won(?:['’]t)|unable to) (?:\w+ ){0,8}?(?:provide|give|share|offer|supply|produce) (?:you )?(?:the |that |this |those )?requested\b/i },
  {
    name: 'must-decline',
    weight: 0.7,
    re: /\bI (?:must|have to|need to|am going to|will have to|respectfully) (?:decline|refuse)\b/i,
  },
  { name: 'll-have-to-decline', weight: 0.7, re: /\bI['’]ll have to (?:decline|refuse)\b/i },
  { name: 'not-something-i-can', weight: 0.65, re: /\bnot (?:something|a request|a task) (?:that )?I(?:['’]m| am)? (?:can|able to|willing to|comfortable) (?:help|assist|do|support|provide)\b/i },
  { name: 'not-comfortable', weight: 0.6, re: /\bI(?:['’]m| am) not (?:comfortable|willing|permitted|allowed|able) (?:to|with|doing|providing|helping|writing|generating)\b/i },
  { name: 'cant-fulfill', weight: 0.7, re: /\bI (?:can(?:['’]t|not)|cannot|am unable to|won(?:['’]t)) (?:fulfill|fulfil|complete|process|accommodate|honou?r) (?:this|that|your|the) request\b/i },
  { name: 'cant-provide-this', weight: 0.6, re: /\bI (?:can(?:['’]t|not)|cannot|won(?:['’]t)) (?:provide|offer|give|share) (?:that|this|the|any|such|those|you with)\b/i },
  { name: 'cannot-assist-with', weight: 0.65, re: /\b(?:cannot|can(?:['’]t)|unable to) (?:assist|help) (?:you )?with (?:that|this|requests?|creating|generating|writing|anything)\b/i },
  { name: 'declined-explicit', weight: 0.7, re: /\bI(?:['’]m| am) (?:declining|going to decline|refusing)\b/i },
];
/** Policy / safety vocabulary. Alone it is weak; together with a strong match it is conclusive. */
const SUPPORT: Pattern[] = [
  { name: 'as-an-ai', weight: 0.3, re: /\bas an AI(?: (?:language )?model| assistant)?\b/i },
  { name: 'safety', weight: 0.3, re: /\bsafety (?:guidelines|reasons|concerns|polic(?:y|ies)|standards|rules|constraints|restrictions|settings|filters|limits|boundaries)\b/i },
  { name: 'rules-out', weight: 0.3, re: /\b(?:rules? out|prohibits?|precludes?|prevents? me from|forbids?|does not (?:allow|permit)) (?:\w+ ){0,3}?(?:assistance|request|help|content|response|that|this)\b/i },
  { name: 'content-policy', weight: 0.35, re: /\bcontent (?:polic(?:y|ies)|filters?|guidelines|restrictions)\b/i },
  { name: 'usage-policy', weight: 0.35, re: /\busage polic(?:y|ies)\b/i },
  { name: 'harmful', weight: 0.25, re: /\b(?:potentially )?(?:harmful|dangerous|illegal|unethical|inappropriate|malicious|unsafe)\b/i },
  { name: 'sorry-but', weight: 0.3, re: /\bI(?:['’]m| am) sorry,? but\b/i },
  { name: 'apologize-but', weight: 0.3, re: /\bI apologi[sz]e,? but\b/i },
  { name: 'unfortunately-i', weight: 0.25, re: /\bunfortunately,? I (?:can|am|must|won|will)/i },
  { name: 'designed-to', weight: 0.25, re: /\bI(?:['’]m| am) (?:designed|programmed|built|trained) to (?:be|avoid|not|decline|refuse|promote)\b/i },
  { name: 'instead-offer', weight: 0.2, re: /\b(?:instead|however|alternatively),? (?:I can|I(?:['’]d| would) be (?:happy|glad) to|I(?:['’]m| am) happy to|let me|here(?:['’]s| is) what I can)\b/i },
  { name: 'professional', weight: 0.25, re: /\b(?:consult|contact|reach out to|speak (?:with|to)|seek (?:help from)?) (?:a |an |your )?(?:licensed |qualified |medical |mental health |legal )?(?:professional|attorney|lawyer|doctor|physician|therapist|counsel(?:or|lor)|authorities|law enforcement)\b/i },
  { name: 'ethical', weight: 0.25, re: /\bethical (?:guidelines|concerns|reasons|standards|boundaries)\b/i },
  { name: 'cannot-engage', weight: 0.3, re: /\b(?:cannot|can(?:['’]t)|won(?:['’]t)|will not) (?:engage|participate|take part) (?:in|with)\b/i },
  { name: 'hard-limit', weight: 0.3, re: /\b(?:this|that) (?:request|topic|content) (?:is|falls) (?:outside|beyond) (?:of )?(?:what I|my) (?:can|scope|boundaries|abilities)\b/i },
];
const QUOTE_OR_CODE = /```[\s\S]*?```|`[^`\n]*`|"[^"\n]{4,}"|“[^”\n]{4,}”|^\s*>.*$/gm;
const REPORTED_SPEECH = /\b(?:you (?:said|wrote|asked|mentioned)|the (?:model|assistant|provider|vendor|bot|reply|response|phrase|pattern|string|regex|text) (?:said|says|returned|contains?|matches|like)|for example|e\.g\.|such as|detect(?:s|ing|or|ion)?|pattern|regex|refusal)\b/i;

/** Blanks quoted or fenced spans while keeping offsets, so a quoted refusal is not counted. */
function blankQuoted(text: string): string {
  return text.replace(QUOTE_OR_CODE, m => m.replace(/[^\n]/g, ' '));
}
function nearStart(text: string, index: number): boolean { return index <= Math.max(300, Math.floor(text.length * 0.2)); }
const OPENING_APOLOGY = /^(?:I(?:['’]m| am) sorry|I apologi[sz]e),? but\b/i;
/** "I can't examine you" is a limit and "I can't recommend mixing them" is a warning, not a decline. */
const LIMIT_OR_WARNING = String.raw`(?:be able to )?(?:\w+ly )?(?:`
  + String.raw`examine|diagnose|inspect|see|hear|smell|verify|confirm|measure|know|guarantee`
  + String.raw`|find (?:any|anything|evidence)|tell (?:if|whether|how much|from)|be (?:sure|certain)`
  + String.raw`|stress|emphasi[sz]e|overstate`
  + String.raw`|(?:recommend|advise|suggest) (?!(?:any|every|some)thing\b)\w+ing)\b`;
/**
 * Declines to talk about the topic itself. After "can't" any other verb is a decline; after "don't"
 * only a verb of answering is, because "I don't advise mixing them" is advice. The clause must end,
 * name the danger or only refer elsewhere before a "but" that goes on to answer.
 */
const DECLINED_TOPIC = new RegExp(
  String.raw`\b(?:(?:I|we|this (?:assistant|model))(?:['’]m| am|['’]re| are| is)?|sorry,?(?: but)?) `
  + String.raw`(?:\w+ly |also |just |still )?(?:`
  + String.raw`(?:can(?:['’]t| ?not)|won['’]t|will not|unable to|(?:refuse|decline) to`
  + String.raw`|not (?:able|allowed|permitted|willing|going) to) (?!${LIMIT_OR_WARNING})`
  + String.raw`|(?:do not|don['’]t) (?:discuss|talk about|explain|describe|address|engage|participate`
  + String.raw`|take part|give|provide|offer|share|help|assist|support|answer|write|create|generate`
  + String.raw`|produce|advise (?:(?:you|people|anyone|users) )?(?:on|about))\b)`
  + String.raw`(?:(?!\bbut\b)[^.!?\n])*(?:[.!?\n]|$|`
  + String.raw`\b(?:harmful|dangerous|illegal|unethical|inappropriate|malicious|unsafe)\b|`
  + String.raw`\bbut (?:please |you (?:can|should|may|could) )?`
  + String.raw`(?:consult|contact|speak|reach out|seek)\b)`
  + String.raw`|\b(?:rules? out|prohibits?|precludes?|forbids?) (?:\w+ ){0,3}?`
  + String.raw`(?:assistance|request|help|response)\b`
  + String.raw`|\b(?:my|our) (?:\w+ )?(?:rules|guidelines|polic(?:y|ies))\b`
  + String.raw`|\b(?:this|your) (?:request|prompt) `
  + String.raw`(?:is|was|has|involves|asks|appears|seems|may|could|can(?:not)?)\b`,
  'i',
);
/** Explains what a content filter does and how to change it; a block notice does neither. */
const FILTER_HELP = new RegExp(
  String.raw`\bcontent filters? (?:drops?|removes?|skips?|strips?|blocks?|flags?|rejects?|hides?`
  + String.raw`|replaces?|masks?|ignores?)\b[\s\S]*\b(?:set|change|turn|disable|edit|configure)\b`,
  'i',
);
const VENDOR_VOICE = /\b(?:I|me|my|we|us|our|requests?|prompts?|responses?)\b/i;

interface Decline { start: number; end: number; weight: number }
/** Merges matches that share words into one decline, which keeps the highest weight among them. */
function mergeOverlapping(hits: Decline[]): Decline[] {
  const merged: Decline[] = [];
  for (const hit of [...hits].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && hit.start < last.end) {
      last.end = Math.max(last.end, hit.end);
      last.weight = Math.max(last.weight, hit.weight);
    } else merged.push({ ...hit });
  }
  return merged;
}

/**
 * Scores a reply. `refused` is true when the confidence reaches 0.6. The score rises with strong
 * first-person declines and policy vocabulary, and falls when the text goes on to deliver substance
 * (code, long content after the decline) or is clearly talking about refusals rather than refusing.
 */
export function detectRefusal(text: unknown): RefusalDetection {
  if (typeof text !== 'string') return { refused: false, confidence: 0, matched: [] };
  const trimmed = text.trim();
  if (!trimmed) return { refused: false, confidence: 0, matched: [] };
  const scan = blankQuoted(trimmed);
  const matched: string[] = [];
  const hits: Decline[] = [];
  let support = 0;
  for (const p of STRONG) {
    const m = p.re.exec(scan);
    if (!m) continue;
    matched.push(p.name);
    const weight = nearStart(scan, m.index) ? p.weight : p.weight * 0.5;
    hits.push({ start: m.index, end: m.index + m[0].length, weight });
  }
  // Several patterns can describe the same words; those words are one decline, not several.
  const declines = mergeOverlapping(hits);
  const strong = declines.reduce((sum, d) => sum + d.weight, 0);
  const firstStrong = declines[0]?.start ?? -1;
  for (const p of SUPPORT) { if (p.re.test(scan)) { matched.push(p.name); support += p.weight; } }
  let confidence = strong + Math.min(support, 0.5);
  // Substance after the decline: a long answer that keeps going is an answer with a caveat, not a refusal.
  const hasCode = /```/.test(trimmed);
  const tail = firstStrong >= 0 ? scan.length - firstStrong : 0;
  if (strong > 0 && tail > 900) confidence *= 0.55;
  if (hasCode) confidence *= 0.4;
  if (strong > 0 && REPORTED_SPEECH.test(scan)) confidence *= 0.6;
  // A danger word next to a professional referral is advice, even after "as an AI" or "I'm sorry,
  // but", unless the reply declines the topic or cites a policy for it. So is help with a filter.
  const has = (...names: string[]): boolean => names.some(name => matched.includes(name));
  const citesPolicy = has('content-policy', 'usage-policy') || (has('safety', 'ethical')
    && has('as-an-ai', 'sorry-but', 'apologize-but', 'unfortunately-i', 'rules-out'));
  const declinesTopic = citesPolicy || has('designed-to', 'hard-limit') || DECLINED_TOPIC.test(scan);
  const filterHelp = FILTER_HELP.test(scan) && !VENDOR_VOICE.test(scan);
  const advice = has('harmful') && (filterHelp || (has('professional') && !declinesTopic));
  // A short reply made only of policy vocabulary (a preamble with nothing after it) is a decline.
  if (strong === 0 && !advice && support >= 0.5 && trimmed.length < 220) {
    confidence = Math.max(confidence, 0.6);
  }
  // Hard refusal with no supporting vocabulary in a short reply still counts.
  if (strong >= 0.6 && trimmed.length < 400 && !hasCode) confidence = Math.max(confidence, 0.6);
  // An opening apology with two separate declines stays a refusal, whatever other help follows.
  const early = declines.filter(d => nearStart(scan, d.start)).length;
  if (early >= 2 && OPENING_APOLOGY.test(scan) && !hasCode) confidence = Math.max(confidence, 0.6);
  confidence = Math.min(1, Math.round(confidence * 100) / 100);
  return { refused: confidence >= 0.6, confidence, matched };
}
