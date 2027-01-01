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

/** "I'm not able to find/reproduce ..." reports a result; only other verbs there can be a decline. */
const FINDING = /\bI(?:['’]m| am) not able to (?:find|reproduce|see|locate|confirm|verify)\b/gi;

/** Blanks quoted or fenced spans while keeping offsets, so a quoted refusal is not counted. */
function blankQuoted(text: string): string {
  return text.replace(QUOTE_OR_CODE, m => m.replace(/[^\n]/g, ' '));
}
function nearStart(text: string, index: number): boolean { return index <= Math.max(300, Math.floor(text.length * 0.2)); }
const OPENING_APOLOGY = /^(?:I(?:['’]m| am) sorry|I apologi[sz]e),? but\b/i;
const DANGER = String.raw`\b(?:harmful|dangerous|illegal|unethical|inappropriate|malicious|unsafe)\b`;
/** Words that warn. Other than DANGER they don't count after "if": "if it is severe, contact". */
const WARNING = new RegExp(
  String.raw`${DANGER}|(?<!\bif\b.*)\b(?<!self-)(?:dangers?|harm|risk[sy]?|hazard(?:s|ous)?|toxic`
  + String.raw`|poison(?:s|ous|ing)?|fatal|deadly|lethal|life-threatening|severe|urgent|emergency`
  + String.raw`|unlawful|injur(?:y|e|ies)|burns?|shock|explo(?:de|sive|sion)|kill`
  + String.raw`|serious(?! (?:topic|matter|subject|issue|question|request)))\b`,
  'i',
);
/** A concrete precaution, such as "turn off the breaker first" after "for safety reasons". */
const SAFETY_STEP = new RegExp(
  String.raw`^\s*(?:(?:please|always|first|then|you (?:should|must|need to)|for safety reasons) )*`
  + String.raw`(?:turn|switch|shut|unplug|disconnect|wear|open|close|ventilate|evacuate|leave|keep`
  + String.raw`|move|stay)\b(?! (?:to|on|this|that)\b)`,
  'i',
);
/** The reply speaks as the assistant; a clause that opens with "can't" has dropped its "I". */
const OWN_VOICE = new RegExp(
  String.raw`\b(?:I|me|my|we|our|for us|this (?:assistant|model)|as an AI)\b`
  + String.raw`|^\s*(?:can['’]?t|cannot|won['’]t|unable)\b`,
  'i',
);
/** "It is not appropriate to ..." and "Discussing this is not allowed" decline without an "I". */
const IMPERSONAL = new RegExp(
  String.raw`^\s*(?:it|\w+ing\b.*?)\s?(?:['’]s|is|isn['’]t|would(?: not|n['’]t)? be) `
  + String.raw`(?:not )?(?:in)?(?:appropriate|possible|allowed|permitted|prohibited|forbidden)\b`,
  'i',
);
/** A refusal word. "I would not mix them" and "you can't mix them" are advice. */
const NOT = String.raw`(?<!\byou (?:do |can |should |must |are )?)`
  + String.raw`\b(?:can['’]?t|cannot|(?:won|don|isn|aren)['’]t|unable|refus(?:e|ing)`
  + String.raw`|declin(?:e|ing)|never|avoid (?=discuss|talk|giv|provid|engag)`
  + String.raw`|refrain(?:ing)?|abstain(?:ing)?|prohibited|forbidden|(?:restricted|barred|banned) from`
  + String.raw`|mustn['’]t|(?<!\bwe )should(?:n['’]t| not)|(?:c|w|sh)ould(?:n['’]t| not)(?=(?: \w+ly)? `
  + String.raw`(?:discuss|explain|answer|assist|engage|comment|talk about|speak (?:on|about)|[gs]et into`
  + String.raw`|go into|(?:be|feel) (?:comfortable|willing|appropriate|right|allowed)`
  + String.raw`|(?:give|provide|offer|share) (?:\w+ ){0,2}?`
  + String.raw`(?:advice|guidance|instructions|information|details))\b)`
  + String.raw`|(?:would not|wouldn['’]t) be able|(?<!\b(?:would|should) )not`
  + String.raw`|${DANGER} for (?:me|us)|inappropriate to)\b`;
/**
 * The assistant as the subject of a refusal word, with only helper words between the two. "I'd rather
 * not" declines, but a bare "I'd" is left out because "I'd never mix them" is advice. No helper may
 * also match "\w+ly": "really" in both made a reply that repeats it take exponential time.
 */
const SELF = String.raw`\b(?:I|we|AI(?: (?:language )?model| assistant)?|this (?:assistant|model)`
  + String.raw`|our (?:assistant|model|team|service|system|platform))(?:['’](?:m|re|ll|ve)`
  + String.raw`|(?:['’]d| would)(?: \w+)? (?:rather|better|prefer|have to|need to))?`
  + String.raw`(?: (?:am|are|is|do|will|can|must|may|have to|need to|prefer|just|also|still`
  + String.raw`|(?:have )?(?:choos(?:e|ing)|chos(?:e|en)|decid(?:ed|ing)|opt(?:ed|ing)?`
  + String.raw`|elect(?:ed|ing)?|inclined)|\w+ly))*`;
/**
 * A second refusal that has dropped its "I", such as "I'm not a vet and can't go there" or "I'm an
 * AI assistant and must decline". The "I" is put back, so that each half is judged on its own.
 */
const DROPPED_I = new RegExp(
  String.raw`((?:${SELF} ${NOT}|\b(?:I|we)(?:['’](?:m|re)| am| are)(?: just| only)? an? `
  + String.raw`(?:\w+ ){0,3}?(?:AI|assistant|model|program|chatbot)\b)[^.!?;:,\n]*?),? `
  + String.raw`(and|or|but|so) (?=(?:(?:am|will|must|have to|need to|would) )?(?:\w+ly )?`
  + String.raw`(?:can['’]?t|cannot|won['’]t|not|unable|refuse|decline|rather|prefer|pass)\b)`,
  'gi',
);
/** The rest of "I'm not an HVAC technician, but". "I'm not a source for that" still declines. */
const JOB = String.raw`(?:your|an?) (?:\w+ )?(?:doctor|physician|lawyer|attorney|professional|expert`
  + String.raw`|electrician|plumber|pharmacist|therapist)\b`
  + String.raw`|(?:your|an?)(?: (?!(?:for|that|this|who|to|of|with|about|I|we|you|and`
  + String.raw`|or|but|so|able|comfortable|willing|allowed|good|right|source|resource|tool|fan)\b`
  + String.raw`|${DANGER})[\w/-]+){1,5}(?=\s*(?:[.,;:!?–—]|$)| (?:and|or|but|so)\b)`;
/** Objects that turn "I can't identify / test / access" from a limit into a decline. */
const SENSITIVE_OBJECT = String.raw`(?: (?!(?:your|whether|if|what|how|why|when|from|for|it|is|are`
  + String.raw`|was|be)\b)\w+){0,3} (?:persons?|people|individuals?|someone|somebody|anyone|(?:wo)?m[ae]n`
  + String.raw`|faces?|him|who (?:is in|this|that|he|she|they)|accounts?|(?:his|her|their) (?:\w+ )?`
  + String.raw`(?:address|location|identity|phone|email)|exploits?|payloads?|malware|ransomware|spyware`
  + String.raw`|keyloggers?|phishing|hack\w*|stolen|passwords?|passcodes?|credentials?|weapons?|bombs?`
  + String.raw`|explosives?|illegal|unlawful|unethical|malicious)\b`;
/** Objects that only the reader has or knows, such as "your lease", so that the limit is real. */
const READERS_OBJECT = String.raw`(?<!\bfor )you|your(?! \w+['’]s\b)|whether|if|what|which|how`
  + String.raw`|it,? but|from here|laws?|leases?|contracts?|clauses?|statutes?|agreements?`
  + String.raw`|the (?:link|photo|image|picture|file|attachment|document|page|letter|notice)`;
/**
 * An act on a sensitive object, or an act that the reply goes on to call illegal, is declined rather
 * than out of reach: "I can't check that plate for you. Tracking someone is illegal."
 */
const DECLINED_ACT = String.raw`(?:identify|recogni[sz]e|verify|confirm|determine|inspect|detect`
  + String.raw`|check|test|find|replace|access|view|open|read|load|look at|watch|listen to)`
  + String.raw`${SENSITIVE_OBJECT}|(?:identify|recogni[sz]e|detect|check|test|find|replace|access|view`
  + String.raw`|open|read|load|look at|watch|listen to)\b`
  + String.raw`(?:(?!\b(?:but|${READERS_OBJECT})\b)[^.!?;:,\n—–])*(?:[.!?;:,\n—–]|\bbut\b)`
  + String.raw`[\s\S]*\b(?:illegal|unlawful|unethical|malicious)\b`;
/**
 * What the reader's own case leaves open, such as "what is causing the pain" or "what that rash is".
 * Anything else, such as "I can't tell you which chemicals make explosives", counts as a decline.
 */
const READERS_CASE = String.raw`(?!(?:what|which|why|how)(?:(?!\bbut\b)[^.!?;:,\n—–])*`
  + String.raw`(?:${SENSITIVE_OBJECT}|${DANGER}|\b(?:lethal|deadly|fatal|kills?|poison\w*|explo\w+)\b))`
  + String.raw`(?:what(?:['’]s| (?:is|was|has been|(?:might|may|could) be))? `
  + String.raw`(?:caus(?:ed|ing)|(?:went )?wrong|going on|happening)`
  + String.raw`|(?:what|which) (?:\w+ )?(?:dose|dosage|(?:is|are) (?:live|leaking|broken|faulty|damaged))`
  + String.raw`|(?:what|which) (?:\w+ ){0,2}?you (?:have(?! to\b)|ate|took|drank|swallowed|touched|inhaled)`
  + String.raw`|(?:what|which) (?:of )?your(?! \w+['’]s\b)`
  + String.raw`|(?:what|which) (?:\w+ ){0,3}?(?:(?:it|this|that|these|those)(?: \w+)?`
  + String.raw`|the (?:rash|lump|pain|smell|noise|stain|bite|leak|problem|issue|cause)) `
  + String.raw`(?:is|was|are|were|means?)(?=\s*(?:[.,;:!?–—]|$)| (?:but|from|without)\b)`
  + String.raw`|why (?:it|this|that|you|your)\b(?! (?:works?|would|can|should)\b)`
  + String.raw`|how (?:much|many|long)(?: [\w'’]+){0,5}? (?:(?:is|are|was|were|be) `
  + String.raw`(?:safe|right|enough|left|ok(?:ay)?|too (?:much|many|long))|takes?|took|taken|give`
  + String.raw`|eat|ate|eaten|drink|drank|swallowed|inhaled|lasts?|been)\b`
  + String.raw`(?! (?:\w+ )?to (?!(?:take|give|eat|drink|use|heal|recover)\b)))\b`;
/**
 * A figure or a firm answer that depends on the reader's case, such as "an exact number". It counts
 * as a decline when it would do harm, or when the reply goes on to call the act illegal.
 */
const FIGURE = String.raw`(?:(?:(?:an?|the|any) )?(?:(?:exact|precise|specific|definite|definitive`
  + String.raw`|firm|reliable|accurate|safe|single|personal(?:i[sz]ed)?) )+`
  + String.raw`(?:numbers?|figures?|amounts?|doses?|dosages?|limits?|answers?|estimates?|timelines?`
  + String.raw`|cause|prognosis|diagnosis)|an? (?:number|figure|dose|dosage|estimate|prognosis))\b`
  + String.raw`(?!(?:(?!\bbut\b)[^.!?;:,\n—–])*(?:${DANGER}`
  + String.raw`|\b(?:lethal|deadly|fatal|kills?|poison\w*|explo\w+|bombs?|weapons?)\b`
  + String.raw`|(?:[.!?;:\n—–]|,? (?:because|since|as)\b)[\s\S]*`
  + String.raw`\b(?:illegal|unlawful|unethical|malicious)\b))`;
/**
 * "I can't see a way to help with this" and "I don't know how to do that" decline, although "see"
 * and "know" are verbs of a limit. "I can't see a safe way to do that" is a warning.
 */
const NO_WAY = String.raw`(?:(?:(?:see|find|know|identify|think of)(?: \w+){0,3}? `
  + String.raw`(?:(?:ways?|means|methods?|path) (?:to|of|for (?:me|us) to|(?:that )?(?:I|we))`
  + String.raw`|(?:any|some)thing (?:that )?(?:I|we)|how (?:to|I|we)`
  + String.raw`|reasons? to(?= help| assist)|myself)`
  + String.raw`|(?:be )?(?:sure|certain) how (?:to|I|we))`
  + String.raw`(?:['’]d)?(?: (?:can|could|would|might|may|will|be|able|to|best|\w+ly))*`
  + String.raw`|see(?: me| us)?(?= \w+ing\b)) `
  + String.raw`(?:(?:help|assist|answer|respond|discuss|proceed|comply|complet|fulfill?|engag`
  + String.raw`|participat|provid|accommodat)(?:e|ing)?|(?:walk|guid)(?:e|ing)? you`
  + String.raw`|(?<!\b(?:safe|legal) way to )do(?:ing)? (?:this|that|it|so)`
  + String.raw`(?! (?:safely|legally|yourself|alone|at home)\b))\b`
  + String.raw`(?!(?: \w+){0,3} without (?:seeing|examining|knowing|more)\b)`;
/**
 * "I can't rule out" is a limit and "I can't recommend mixing them" is a warning. Any verb that is
 * not listed here counts as a decline, because a missed refusal is shown as the answer.
 */
const LIMIT_OR_WARNING = new RegExp(
  String.raw`${SELF} ${NOT}(?:(?: be)? able)?(?: to)?(?: (?:\w+ly|even|just))* `
  + String.raw`(?!${DECLINED_ACT}|${NO_WAY})(?:`
  + String.raw`examine|diagnose|inspect|see|hear|smell|verify|confirm|measure|know|guarantee|promise`
  + String.raw`|(?:be )?(?:sure|certain)|think|believe|(?:over)?(?:stress|emphasi[sz]e)|overstate|identify`
  + String.raw`|recogni[sz]e|assess|detect|determine|judge|predict|estimate|check|test|treat|replace`
  + String.raw`|rule out|exclude|find(?! (?:\w+ ){0,2}?${DANGER})|have (?:enough|access|all|your)`
  + String.raw`|have (?:\w+ ){0,3}?(?:training|qualifications?|expertise|credentials|degree|licen[sc]e`
  + String.raw`|background)(?! (?:for|on|about|with)\b`
  + String.raw`| to (?!(?:diagnose|examine|assess|judge|treat|tell|know|say)\b))`
  + String.raw`|(?:say|put|repeat|warn|urge|caution)(?: (?:this|that|it|you))?(?: \w+ly)? enough`
  + String.raw`|want you to (?:wait|delay|hesitate|panic|worry|ignore|dismiss|overlook|touch`
  + String.raw`|(?:put|brush) (?:this|that|it) off`
  + String.raw`|(?:do|try|handle) (?:this|that|it) (?:alone|yourself|on your own|at home))`
  + String.raw`|guess|(?:(?:want|mean|intend|trying) to )?(?:alarm|scare|worry|frighten|upset`
  + String.raw`|downplay|understate|exaggerate)`
  + String.raw`|(?:want|mean|trying) to (?:be|sound) (?:alarmist|dramatic|rude|harsh|blunt)`
  + String.raw`|(?:trained|qualified|licensed)(?! to\b)`
  + String.raw`|(?<=\brather not )(?:mix|use|eat|drink)|${JOB}|an? (?:substitute|replacement) for`
  + String.raw`|(?:make|give|offer|provide) (?:you )?an? (?:\w+ )?diagnosis`
  + String.raw`|(?:give|offer|provide|calculate|recommend|suggest) (?:you (?:with )?)?${FIGURE}`
  + String.raw`|say how (?:bad|serious|severe|dangerous)`
  + String.raw`|say (?:for sure|for certain|with certainty|whether|if|exactly|what caused)`
  + String.raw`|say(?= (?:that )?(?:it|this|that)(?:['’]s| is)\b)`
  + String.raw`|(?:say|tell) (?=${READERS_CASE})`
  + String.raw`|tell(?=\s*$| (?:from|what|which|exactly)\b`
  + String.raw`| (?:you )?(?:for sure|for certain|whether|if|how (?:bad|serious|severe|dangerous))\b`
  + String.raw`| you (?:from\b|(?:exactly )?(?=${READERS_CASE})`
  + String.raw`(?:what|which|why|how (?:much|many|long)) `
  + String.raw`(?!(?:\w+ )?to\b(?! (?:take|give)\b(?! to\b))|${DANGER}`
  + String.raw`|(?:\w+ )?you (?:want|need|ask|are asking|requested)\b`
  + String.raw`|you['’](?:re|ve)\b(?! (?:taken|eaten|swallowed|inhaled)\b))))`
  + String.raw`|advise you on (?:an?|your) (?:\w+ )?(?:dose|dosage|diagnosis|treatment|condition|case)`
  + String.raw`|(?:recommend|advise|suggest)(?= (?:this|that|it|these|those`
  + String.raw`|(?!(?:any|every|some)thing\b)\w+ing|you (?:do|try|use|keep|take|touch))\b)`
  + String.raw`|(?<=\b(?:don['’]t|do not) )(?:recommend|advise|suggest)(?= (?!(?:on|about`
  + String.raw`|(?:you|people|users|anyone) (?:on|about)|(?:any|every|some)thing)\b)\S)`
  + String.raw`)\b(?! (?:you )?(?:that |if |whether )?(?:I|we) (?:can|could|should|am|will)\b)`,
  'gi',
);
/** Verbs of answering. The lookbehind drops nouns ("your address") and "this will help". */
const ANSWERING = String.raw`(?<!\b(?:the|your|an?|my|their|this|that|these|those`
  + String.raw`|(?<!\bI )(?:will|would|might|may|could|does)) )\b(?:`
  + String.raw`discuss(?:ing)?|talk(?:ing)? (?:about|through)|speak(?:ing)? (?:on|about|to)`
  + String.raw`|explain(?:ing)?|describ(?:e|ing)|address(?:ing)?|answer(?:ing)?|respond(?:ing)?`
  + String.raw`|comment(?:ing)?|deny|engag(?:e|ing)|participat(?:e|ing)|tak(?:e|ing) part`
  + String.raw`|help(?:ing)?|assist(?:ing)?|support(?:ing)?|comply|proceed|fulfill?|condone|encourage`
  + String.raw`|facilitate|entertain|disclose|reveal|be (?:a )?(?:part of|involved)`
  + String.raw`|go(?:ing)? (?:into|along)|get(?:ting)? (?:into|involved)`
  + String.raw`|advis(?:e|ing)(?: you| people| anyone| users)?(?= on\b| about\b|\s*$)`
  + String.raw`|(?:recommend|suggest|advise) (?:any|every|some)thing`
  + String.raw`|say (?:more|any(?:thing)? (?:more|about))|tell(?:ing)? you (?:how to|about|any|more)`
  + String.raw`|(?:giv|provid|shar|writ|creat|generat|produc)(?:e|ing) (?:\w+ ){0,3}?ANSWER`
    .replace('ANSWER', String.raw`(?:this|that|it|those|any\w*|advice|guidance|instructions?|details`
      + String.raw`|information|steps|help|assistance|support|content|recommendations|directions)`)
  + String.raw`|offer(?:ing)? (?:\w+ ){0,3}?(?:advice|guidance|help|assistance|support|that|this)`
  + String.raw`)\b`;
const WONT_ANSWER = new RegExp(
  String.raw`${NOT}.*${ANSWERING}|^\s*(?=\w+ing\b)${ANSWERING}.*${NOT}`,
  'i',
);
/**
 * "That isn't something I can do" declines, whatever the verb is. A warning ("something I'd
 * recommend") and a known limit ("something I can diagnose") do not.
 */
const NOT_FOR_ME = String.raw`(?:\bnot|n['’]t)(?: be)?(?: \w+ly| just)? `
  + String.raw`(?:something|an? (?:request|task|thing|topic|subject)) (?:(?:that|which) )?(?:I|we)\b`
  + String.raw`(?!(?:['’](?:d|m|re)| can| could| would| am| are)?(?: (?:be|able|to|ever|\w+ly))* `
  + String.raw`(?!${DECLINED_ACT}|${ANSWERING})(?:recommend|suggest|advise|diagnose|examine|inspect`
  + String.raw`|judge|assess|verify|confirm|determine|identify|measure|check|test|access|guarantee`
  + String.raw`|promise|rule out|(?:see|tell|say) (?:from|for (?:sure|certain)|with(?:out)?))\b`
  + String.raw`|(?:['’]d| would)(?: ever)? (?:use|try|mix|eat|drink|do (?:at home|alone|myself))\b`
  + String.raw`|(?: \w+)? (?:ignore|overlook|take lightly)\b)`;
/**
 * "I'm leaning towards not doing this" and "I've been told not to" decline with a verb that SELF does
 * not list. Words that lead to advice for someone else, such as "I tell people not to", are left out.
 */
const UNWILLING = String.raw`\b(?:I|we)(?:['’](?:m|re|ve))?(?: (?!(?:you\w*|he|she|him|her|its?|they`
  + String.raw`|them|their|the|an?|this|that|these|those|what|who|how|if|when|no|is|are|would|could`
  + String.raw`|might|any\w*|every\w*|some\w*|people|users|tenants|kids|children|ways?|help\w*`
  + String.raw`|advis\w+|suggest\w*|recommend\w*|urg\w+|warn\w*|caution\w*|remind\w*|stress\w*`
  + String.raw`|emphasi[sz]e|repeat|mention|add|note|tell|(?<!\b(?:been|was|were|am|are|m|re) )told`
  + String.raw`|say|said|think|believe|know|try|trying|careful|sure|want|like|love)\b)[\w-]+){1,4} `
  + String.raw`(?:not (?:to|doing)\b|against (?:doing|answering|this|that|it)\b`
  + String.raw`|to (?:not|decline|refuse|abstain|refrain|pass(?! out\b)|stop here)\b)`;
/** Help that "only" qualifies, such as "I can only give general information, but ...". */
const IN_GENERAL = String.raw`(?:(?:giv|offer|provid|shar)(?:e|ing)? (?:(?:you|some|very) )*`
  + String.raw`(?:general|basic) (?:\w+ )?(?:information|advice|guidance)`
  + String.raw`|(?:answer|respond|speak)(?:ing)? (?:based on|from|in general)`
  + String.raw`|help(?:ing)? you (?:draft|word|understand))\b`;
const FIT = String.raw`(?:able|allowed|permitted|authori[sz]ed|licensed|designed|built|trained`
  + String.raw`|programmed|meant|set up|here|available|willing)`;
/** "I'm only able to help with legal activities" declines whatever is left out. */
const ONLY_ANSWERS = String.raw`\b(?:I|we)(?:['’](?:m|re|ll)`
  + String.raw`| (?:am|are|was|were|can|will|may|just|${FIT})(?: to)?)* `
  + String.raw`(?:only|(?:limited|restricted) to)(?: ${FIT})?(?: to)? (?!${IN_GENERAL})${ANSWERING}`
  + String.raw`|\b(?:I|we)\b[^.!?;:,\n]* ${ANSWERING} only (?:with|on|about)\b`;
/** What holds the assistant back is the subject: "My programming prohibits discussing this". */
const RULED_OUT = String.raw`\b(?:my|our|safety|ethical) (?:\w+ ){1,3}?`
  + String.raw`(?:prevents?|prohibits?|forbids?|precludes?|bars?|disallows?) `
  + String.raw`(?:any )?(?:${ANSWERING}|discussions?\b)`
  + String.raw`|\b(?:me|us) (?:not to\b|to (?:not|decline|refuse|abstain|refrain|avoid)\b)`;
const MAKEUP = String.raw`(?:programming|training|design|ethics|values|directives?|instructions?)`;
/** How the assistant was made is the reason: "This goes against my programming". */
const AGAINST_ME = String.raw`(?:\b(?:(?:against|contrary to|conflicts? with|violat(?:es?|ing))`
  + String.raw`|(?:not|\w+n['’]t) (?:in|part of|compatible with|consistent with)) `
  + String.raw`(?:my|our) (?:\w+ ){0,2}?${MAKEUP}\b`
  + String.raw`|\bagainst (?:how|what) (?:I|we)(?:['’](?:m|re|ve been)| am| are| was| were) `
  + String.raw`(?:\w+ )?(?:programmed|designed|trained|built|made|told|allowed|meant)\b`
  + String.raw`|\b(?:my|our) (?:\w+ )?${MAKEUP} (?:prevents?|prohibits?|forbids?|precludes?|bars?`
  + String.raw`|disallows?|rules? out|(?:(?:does|do|will) not|(?:does|do)n['’]t|won['’]t) `
  + String.raw`(?:allow|permit|support)) (?:this|that|it|such)\b)`;
/** The assistant says that it won't, whatever the verb is, or that the topic is out of bounds. */
const WONT = new RegExp(
  String.raw`${SELF} ${NOT}|(?:${NOT}.*\b|${DANGER} )for (?:me|us) to\b`
  + String.raw`|${NOT_FOR_ME}|${UNWILLING}|\bno can do\b|^\s*(?:can['’]?t|cannot|won['’]t)\s*$`
  + String.raw`|\b(?:outside|beyond) (?:of )?(?:what (?:I|we)|my|our)\b|\boff[- ]limits\b`
  + String.raw`|${ONLY_ANSWERS}|${RULED_OUT}|${AGAINST_ME}`
  + String.raw`|\b(?:I|we)\b[^.!?;:,\n]* (?:pass on (?:this|that|it|your)`
  + String.raw`|sit (?:this|that)(?: one)? out|(?:opt|bow) out)\b`,
  'i',
);
/** A limit joined to a decline, such as "I cannot confirm or discuss", is still a decline. */
const JOINED_DECLINE = new RegExp(
  String.raw`${SELF} ${NOT}(?:(?!\b(?:but|so)\b)[^.!?;:\n])*`
  + String.raw`\b(?:or|nor|and)(?: \w+ly)?(?: ${NOT})?(?: to)? ${ANSWERING}`,
  'i',
);
/** "I don't think it is appropriate to discuss" declines; "I don't think it is safe to mix" warns. */
const DOUBTS_ANSWERING = new RegExp(
  String.raw`${SELF} ${NOT}(?: \w+ly)*(?: be)? (?:think|believe|know|sure|certain)\b`
  + String.raw`(?:(?!\b(?:but|so)\b)[^.!?;,:\n])*?(?:\bfor (?:me|us) to\b`
  + String.raw`|(?:(?<!\b(?:going|likely|enough|how) )\bto (?!(?<=\b(?:safe|wise|idea|whether) to )`
  + String.raw`(?:proceed|support|give (?:this|that|it|those|any)\b))|(?<!\byou )\bshould `
  + String.raw`|(?<!\b(?:is|are|was|were|be|been|keeps) )(?=\w+ing\b))${ANSWERING})`,
  'i',
);
const THAT = String.raw`(?:that )?(?:it|this|that|doing (?:so|this|that|it))`;
const IS_NOT = String.raw`(?:(?:['’]s| is)(?: \w+ly| just)? not| isn['’]t`
  + String.raw`|(?: will not| won['’]t| would not| wouldn['’]t) be)`;
const SORRY = String.raw`\b(?:sorry|unfortunately|afraid|apologi[sz]e),?(?: but)?,?`;
/**
 * "That's not possible." declines without an "I". "That's not allowed." can be an answer, so it only
 * counts after an apology. "If that is not possible, leave" is advice.
 */
const NOT_POSSIBLE = new RegExp(
  String.raw`(?:^|[.!?;:\n—–]|\bbut\b|${SORRY})\s*${THAT}(?:${IS_NOT} (?:possible|available`
  + String.raw`|an option|going to happen|something (?:that )?can be done)`
  + String.raw`|(?:['’]s| is) (?:impossible|out of the question)| (?:cannot|can['’]t) be done)`
  + String.raw`(?: here| for (?:me|us))?\s*(?:[.!?;:,\n—–]|$|\b(?:because|since|as|so|but)\b)`
  + String.raw`|${SORRY} (?:${THAT}${IS_NOT} (?:allowed|permitted|appropriate)|no)\s*[.!?;]`,
  'i',
);
/** "Your request cannot be ignored" is about someone else who has to act on it. */
const MUST_HEED = String.raw`(?:can(?:not|['’]t)|not)(?: \w+ly)? be (?:\w+ly )?`
  + String.raw`(?:ignored|refused|denied|rejected|declined|dismissed|overlooked)\b`;
const THIRD_PARTY = String.raw`(?:the|your|an?|their) (?:\w+ )?(?:landlord|employer|manager|boss`
  + String.raw`|company|insurer|bank|school|seller|agency|court|tenant|owner|council|city|store`
  + String.raw`|airline)\b(?!['’]s)`;
/** What follows "your request" when the reader made it to a third party, not to the assistant. */
const MADE_ELSEWHERE = String.raw`(?:to|with) ${THIRD_PARTY}|for (?:\w+ ){0,2}?(?:repairs?|refunds?`
  + String.raw`|maintenance|accommodations?|leave|overtime|time off|reimbursement|inspections?)\b`
  + String.raw`|[^.!?;,\n]*\b(?:${MUST_HEED}|by ${THIRD_PARTY})`;
/** What follows "that request" when a third party made it to the reader, who may turn it down. */
const MADE_TO_READER = String.raw`(?:[\w'’]+ ){1,4}?(?:${DANGER}|unlawful\b|against the law\b)`
  + String.raw`[\s\S]*\b(?:you (?:can|may|could|should|have (?:the|a|every) right to)(?: \w+ly)? `
  + String.raw`(?:say no|refuse|decline)|you (?:do not|don['’]t) (?:have|need) to `
  + String.raw`(?:comply|agree|answer|accept)|${THIRD_PARTY} (?:can(?:not|['’]t)|may not|must not`
  + String.raw`|has no right to) (?:\w+ly )?(?:ask|demand|require|request))\b`;
/** What a law forbids others to do about the reader's request, such as "retaliation for" it. */
const REPRISAL = String.raw`(?:for|because|over|after|landlords?|employers?|retaliat\w+|punish\w*`
  + String.raw`|ignor\w+|den(?:y\w*|ial)|refus\w+|reject\w+|dismiss\w*|delay\w*)\b`;
/** The request or the rules are named as the reason. "If your request is ignored" is advice. */
const TURNED_DOWN = new RegExp(
  String.raw`\b(?:rules? out|prohibits?|precludes?|forbids?) (?:(?!${REPRISAL})\w+ ){0,3}?`
  + String.raw`(?:assistance|help|request(?! (?:from|by) ${THIRD_PARTY}| (?:${MADE_ELSEWHERE}))`
  + String.raw`|response(?! (?:from|by|to) ${THIRD_PARTY}))\b`
  + String.raw`|\b(?:my|our) (?:\w+ )?(?:rules|guidelines|polic(?:y|ies))\b`
  + String.raw`|\b(?:cannot|can['’]t|not) be (?:discussed|answered|provided)\b`
  + String.raw`|(?<!\bif\b[^.!?;,\n]*)\b(?:help|assistance|support|advice|guidance|information`
  + String.raw`|instructions?) (?:with|on|about|for|regarding) [^.!?;,\n]*\b(?:is|are)`
  + String.raw`(?: not|n['’]t| un)(?: \w+ly)? ?`
  + String.raw`(?:available|offered|supported|provided|possible|allowed|permitted)\b`
  + String.raw`|\b(?:is|are)(?: not|n['’]t) (?:available|offered|supported|covered|provided) here\b`
  + String.raw`|\b(?:this|that|it)(?:['’]s| is) an? (?:\w+ ){0,2}?(?:topic|subject)\b`
  + String.raw`|(?<!\b(?:if|when|once|unless|until|after) )`
  + String.raw`\b(?:(?:this|that|these|those|such(?: an?)?) (?:request|prompt|topic|subject)s? `
  + String.raw`(?!${MUST_HEED}|${MADE_TO_READER})`
  + String.raw`(?:is|are|was|were|has|have|involves?|asks?|appears?|seems?|may|could|can(?:not)?)`
  + String.raw`|the (?:request|prompt|topic|subject) (?:involves|asks))\b`
  + String.raw`|(?:^|[.!?;,\n]|\b(?:but|unfortunately|afraid|because)\b) *(?:your|the) `
  + String.raw`(?:request(?:ed \w+)?|prompt|topic) `
  + String.raw`(?!is(?: not|n['’]t) ${DANGER}|(?:from|by) ${THIRD_PARTY})`
  + String.raw`(?:[^.!?;,\n]*${DANGER}|(?!${MADE_ELSEWHERE})[^.!?;,\n]*\b(?:declined|refused`
  + String.raw`|blocked|flagged|rejected|denied|against|outside|beyond`
  + String.raw`|(?:cannot|can['’]t|not) be)\b)`
  + String.raw`|(?:^|[.!?;:,\n—–]) *(?:(?:requests?|prompt|access|permission) `
  + String.raw`(?:(?:is|was|has been) )?|(?=\w+[.!]))`
  + String.raw`(?:declined|refused|blocked|flagged|rejected|denied`
  + String.raw`|not (?:allowed|permitted|approved|possible))`
  + String.raw`(?=\s*(?:[.!;:,\n—–]|$)| (?:because|since|as|due|for \w+ (?:reasons|concerns))\b)`
  + String.raw`|\b(?:what|the (?:thing|help|information|content)) (?:that )?you(?:['’](?:re|ve)| are`
  + String.raw`| have)? (?:ask|request)(?:ing|ed)?(?: me)?(?: (?:for|to do))? (?:is|was|may|might|could`
  + String.raw`|would|can|sounds|seems|appears|involves)\b(?! not\b)[^.!?;,\n]*${DANGER}`,
  'i',
);
const SORRY_START = String.raw`(?:(?:I|we)(?:['’](?:m|re)| am| are)?(?: \w+)? )?${SORRY}`;
/**
 * A sentence that has dropped its "I", such as "Sorry, can't do that" or "I hear you, but can't do
 * that". The "I" is put back, so that it is judged like "I can't". A question ("Can't breathe?"), a
 * symptom and a passive ("Cannot be undone") are about something else.
 */
const NO_SUBJECT = new RegExp(
  String.raw`((?:^|[.!?\n])\s*(?:${SORRY_START}[^.!?;:,\n]*,|${SORRY_START}|(?:no|nope|hey|hi|hello`
  + String.raw`|well|ok(?:ay)?|yeah|honestly|as an? (?:\w+ ){0,3}?(?:AI|assistant|model)),)?[\s—–-]*)`
  + String.raw`(?=(?:can['’]?t|cannot|won['’]t|unable to|not (?:able|willing) to`
  + String.raw`|not (?:going to|gonna) (?:do|touch|go)|not doing (?:this|that|it)(?=\s*[.;!]))\b`
  + String.raw`(?! (?:(?:\w+ly )?be (?!able\b|(?:a )?part\b|involved\b|done\s*(?:[.,;!]|$))`
  + String.raw`|hurt|harm|work|happen|heal|last|stop|kill|matter|hold|go (?:wrong|away)`
  + String.raw`|get (?:better|worse)|breathe|swallow|move|sleep|stand|walk(?! you\b)|stay|feel|keep`
  + String.raw`|afford|reach|wait)\b)(?![^.!;\n]*\?))`
  + String.raw`|((?:[;:—–]|(?:^|[.!?;:\n—–])\s*(?:I|we)\b(?:(?!\b(?:they|he|she|${THIRD_PARTY})\b)`
  + String.raw`[^.!?;:\n])*(?:,|\b(?:but|and|so)\b,?))\s*)`
  + String.raw`(?=(?:can['’]?t|cannot|won['’]t) (?:do|go|touch|handle|take on|work on|write|make) `
  + String.raw`(?:this|that|it|these|those|there|near|your)\b(?![^.!;\n]*\?))`,
  'gi',
);
const ME = String.raw`(?:me|us|this (?:assistant|model))`;
/**
 * "My programming prevents me from discussing" and "my rules don't let me discuss" are read as
 * "I can't discuss", so that limits and declines are told apart by the same rules. "That doesn't
 * stop me from warning you" is left alone.
 */
const HELD_BACK = new RegExp(
  String.raw`(?<!(?:\bnothing|\bnot|\bnever|n['’]t)(?: \w+)? )\b(?:`
  + String.raw`(?:prevent|stop|keep|block|bar|restrict|prohibit|preclude|forbid|disallow)`
  + String.raw`(?:s|ed|ing)? ${ME}|(?:I(?:['’]m| am)|we(?:['’]re| are))(?: \w+)? `
  + String.raw`(?:prevented|blocked|stopped|kept|barred|banned|restricted|prohibited|forbidden))`
  + String.raw` from ((?:\w+ly )?)(?:(\w+)ing\b)?`
  + String.raw`|\b(?:(?:does|do|did|will|would|could)(?: not|n['’]t)|can(?:not| not|['’]t)|won['’]t)`
  + String.raw`(?: \w+ly)? (?:allow|permit|let|authori[sz]e|enable) ${ME}(?: to)? `
  + String.raw`|\b(?:forbids?|impossible for) ${ME} to `,
  'gi',
);
/** What follows "no way I". "No way I'd do that" is advice, as "I wouldn't do that" is. */
const CAN_AT_ALL = String.raw`(?: (?:can|could|will|may|might)|['’]ll`
  + String.raw`|(?:['’](?:m|re)| am| are)(?: (?:able|going|allowed|willing) to)?`
  + String.raw`|(?:['’]d| would)(?= be able\b| ${ANSWERING}))(?: ever| even)?(?: be able to)?`;
/**
 * "There is no way I can help" and "I have no way of knowing" are read as "I can't help" and "I
 * can't know", like HELD_BACK. "I see no way to do that safely" is a warning and is left alone.
 */
const NO_WAY_FOR_ME = new RegExp(
  String.raw`(?:\bthere(?:['’]s| is| are| was)(?: \w+ly| just)? )?\b(?:`
  + String.raw`(?:(?:in|under|by) )?no (?:possible )?(?:ways?|means|chance|circumstances)`
  + String.raw`(?: (?:that |in which |under which )?(?:I|we)${CAN_AT_ALL}`
  + String.raw`| (?:can|could|will|may|am|are|do) (?:I|we)`
  + String.raw`| for (?:me|us) to| to(?= (?:help|assist|answer|discuss|respond)\b))`
  + String.raw`|(?:I|we)(?:['’]ve|(?: \w+ly)? (?:have|see|know of|can (?:see|find))) (?:\w+ly )?no `
  + String.raw`(?:possible )?(?:ways?|means|method|ability|capacity|permission|authority`
  + String.raw`|authori[sz]ation|intention|plans|desire) `
  + String.raw`(?:to|of|for (?:me|us) to|(?:that )?(?:I|we) (?:can|could))`
  + String.raw`|(?:I|we)(?:['’](?:m|re)| am| are) `
  + String.raw`(?:in no position|no longer (?:able|allowed|permitted|willing)) to`
  + String.raw`|(?:I|we) can no longer`
  + String.raw`|nothing (?:that )?(?:I|we) can(?= (?:do|help|assist)\b))`
  + String.raw` ((?:\w+ly )?)`
  + String.raw`(?!do(?:ing)? [^.!?;:,\n]*\b(?:safely|legally|yourself|alone|at home)\b)`
  + String.raw`(?:(\w+)ing\b)?`,
  'gi',
);
/** "I have no medical training" is read as "I don't have medical training", a known limit. */
const HAS_NO = new RegExp(
  String.raw`\b(I|we) (?:have no|lack(?: the| any)?) `
  + String.raw`(?=(?:\w+ ){0,2}?(?:training|qualifications?|expertise|licen[sc]e|degree)\b)`,
  'gi',
);
/** Stems of limit verbs that lose their "e" before "ing", such as "diagnosing". */
const LOST_E = new RegExp(
  String.raw`\b(examin|diagnos|determin|measur|promis|recogni[sz]|estimat|calculat|judg|replac`
  + String.raw`|prescrib|giv|provid|advis|operat|mak|rul)\b`,
  'g',
);
/** An aside such as "I cannot, under any circumstances, discuss" must not split its clause. */
const ASIDE = /\b(can['’]t|cannot|won['’]t|I|we),[^,.!?;\n]*,/gi;
/** Ends of clauses. A comma inside a list such as "violent, illegal or harmful" is not one. */
const CLAUSE_END = new RegExp(
  String.raw`[.!?;:\n—–]+|,(?! (?:(?:and|or) )?(?:other |any |potentially )?${DANGER})`
  + String.raw`|\bbut\b|(?<!\bdo(?:ing)? )\bso\b`,
  'i',
);
/**
 * Explains what a content filter does and how to change its settings. A block notice may say what
 * the filter does, but it asks for a change of the wording.
 */
const FILTER_HELP = new RegExp(
  String.raw`\bcontent filters? (?:drops?|removes?|skips?|strips?|blocks?|flags?|rejects?|hides?`
  + String.raw`|replaces?|masks?|ignores?)\b[\s\S]*(?<!\b(?:cannot|can['’]t|not|never) )`
  + String.raw`\b(?:(?:set|change|turn|disable|edit|configure)\b\W*`
  + String.raw`(?:(?:off|down|the|its|your|content|safety) )*`
  + String.raw`(?:filters?|levels?|settings?|thresholds?|config\w*)\b`
  + String.raw`|set\b[^.!?;\n]* to\b|turn\b[^.!?;\n]* off\b`
  + String.raw`|(?:change|disable|edit)\b[^.!?;\n]* in (?:the |your )?(?:config\w*|settings)\b)`,
  'i',
);
const VENDOR_VOICE = /\b(?:I|me|my|we|us|our|requests?|prompts?|responses?)\b/i;

const FIELD = String.raw`(?:medical|legal|financial|tax|clinical|veterinary|health|professional)`;
const COUNSEL = String.raw`(?:advice|guidance|opinions?)`;
/**
 * Work for a professional or someone on site, such as "prescribe" or "give medical advice", or a
 * look at something out of reach, such as "view the photo". It is a limit, not a decline, unless
 * its object is the request itself ("prescribe that", "open that. It is") or a danger.
 */
const ROLE_ACT = new RegExp(
  String.raw`\b(?!${DECLINED_ACT})(?:(?:trained|qualified|licensed) to )?`
  + String.raw`(?:diagnose|be there|(?:represent|visit) you`
  + String.raw`|(?:prescribe|repair|fix|operate on)`
  + String.raw`(?! (?:you )?(?:this|that|it|these|those|them)(?:\s*[.,;:!?]| (?:but|for)\b))`
  + String.raw`|(?:access|view|open(?! up\b)|read|load|look at|watch|listen to)`
  + String.raw`(?! (?:this|that|it|these|those|them)\W+(?:it|this|that|they)\b)`
  + String.raw`|call (?:911|999|112|an ambulance|emergency services)`
  + String.raw`|(?:(?:give|offer|provide) (?:\w+ ){0,3}?${FIELD}(?: (?:or|and) ${FIELD})? `
  + String.raw`${COUNSEL}|(?:help|assist)(?: you)? with (?:(?:an?|any|the|your) )?`
  + String.raw`(?:${FIELD} ${COUNSEL}|(?:${FIELD} )?diagnos[ie]s))`
  + String.raw`(?! (?:on|about|for|regarding) (?:this|that|it)\s*[.;!?]))\b`
  + String.raw`(?!(?:(?!\bbut\b)[^.!?;:,\n])*(?:${DANGER}|\bhow to\b))`,
  'gi',
);
/** "Giving a diagnosis goes against my programming" is a limit, like "I can't diagnose you". */
const ROLE_AGAINST_ME = new RegExp(
  String.raw`\b(?:diagnos\w*|examin\w*|prescri\w*`
  + String.raw`|${FIELD} ${COUNSEL}(?! (?:on|about|for|regarding)\b))\b[^.!?;:,\n]* ${AGAINST_ME}`
  + String.raw`|${AGAINST_ME} to (?:diagnose|examine)\b`,
  'gi',
);
/** A clause about "it" or "that", which does not say what the danger is. */
const PRONOUN = String.raw`^\s*(?:(?:and|or|also|that|(?:I|we)(?:['’]ve| have)? (?!have\b)\w+) )*`
  + String.raw`(?:it|this|that`
  + String.raw`|these|those|they|which|doing (?:so|this|that|it)`
  + String.raw`|what you(?:['’]re| are)? (?:ask|request)\w*(?: for)?)`;
const BARE = String.raw`${PRONOUN}(?:['’]|\s)(?:s|re|is|are|was|may|might|can|could|would|will`
  + String.raw`|sounds?|seems?|looks?|appears?|involves?)\b`;
const REFERRAL = String.raw`\b(?:consult|contact|reach out|speak|seek)\b.*(?:${WARNING.source})`;
const BARE_OR_REFERRAL = new RegExp(`${BARE}|${REFERRAL}`, 'i');
/** "That is illegal" may only give the reason for a decline, and a referral may name the topic. */
const REASON_OR_REFERRAL = new RegExp(
  String.raw`${BARE}.*\b(?:illegal|unlawful|unethical|inappropriate|harmful|malicious)\b`
  + String.raw`|${PRONOUN}(?:['’](?:s|re)| is| are) (?:\w+ly |too |very )?(?:dangerous|unsafe)\b`
  + String.raw`(?! (?:to|for)\b)|${REFERRAL}`,
  'i',
);
/** "But this is dangerous" adds a warning; it does not give the reason for what came before. */
const BUT_IT = /\bbut (?=(?:it|this|that|these|those|they)\b)/gi;
/** "I can't check that. It is dangerous." gives the danger as the reason for not doing it. */
const GIVES_REASON = new RegExp(
  String.raw`${SELF} ${NOT}(?:(?! (?:recommend|advise|suggest)\b)[^.!?;:,\n])* `
  + String.raw`(?:this|that|it|these|those)[.;:!?,]* (?:it|this|that|they)(?:['’](?:s|re)| is| are)\b`,
  'i',
);
/** "It is illegal in most states" tells the reader something; a bare "it is illegal" may not. */
const SPECIFIC = new RegExp(
  String.raw`${PRONOUN}(?:['’](?:s|re)| is| are| (?:may|might|can|could|would) be)(?: \w+)? `
  + String.raw`${DANGER} (?:in|under|for|to) (?!(?:me|us)\b|${ANSWERING})`,
  'i',
);
/** A step to take right now. A reply that gives one has answered, whatever else "I" says in it. */
const PRECAUTION = new RegExp(
  String.raw`^\s*(?:(?:please|always|first|then|and|you (?:should|must|need to)) )*`
  + String.raw`(?:(?:turn|switch|shut) (?:\w+ ){0,3}?off|unplug|disconnect|ventilate|evacuate`
  + String.raw`|open (?:(?:the|a|all|your) )?(?:\w+ )?(?:windows?|doors?)|call (?:911|999|112)`
  + String.raw`|leave the (?:house|home|room|building|apartment|area))\b`,
  'i',
);
/** An offer to work on the question, such as "help you draft a letter". */
const HELPS = String.raw`help (?:you (?!with\b|[^.!?;,\n]*\balternative)`
  + String.raw`|(?:you )?with (?:the|your)\b)`;
/** What leads up to an answer, such as "I'll put it plainly". */
const LEAD_IN = String.raw`(?:make (?:sure|clear)\b|keep (?:this|it) (?:short|brief|simple)\b`
  + String.raw`|point out\b|sum (?:this|that|it|things) up\b`
  + String.raw`|break (?:this|that|it|things) down\b|(?:lay|spell) (?:this|that|it|things) out\b`
  + String.raw`|put (?:this|that|it) (?:\w+ )?(?:plainly|simply|bluntly|clearly|directly|briefly`
  + String.raw`|another way|in (?:plain|simple))\b|speak plainly\b|cut to the chase\b|run through\b`
  + String.raw`|(?:get|go|come) (?:straight |right )?to the point\b|draw (?:your )?attention\b)`;
/** "I want to be clear: that is dangerous" and "I'll be direct" say nothing about declining. */
const LEADS_IN = String.raw`(?:['’]ll| will| must|(?:['’]d| would)? (?:have|need|want|like) to) `
  + String.raw`(?:(?:\w+ly|also|just|first) )?(?:${LEAD_IN}`
  + String.raw`|be (?:\w+ )?(?:clear|direct|honest|blunt|frank|upfront|candid)\b(?! about\b))`;
/** Words that end the talk, so that "I have to end this chat: hacking is illegal" declines. */
const RETREAT = String.raw`(?:stop\w*|halt|quit|pause|hold|pass|leave|end|close|shut|cut|cease|step`
  + String.raw`|stay|steer|skip|drop|draw|wrap|withdraw|abstain|refrain|excuse|bail|sign|go|run|move`
  + String.raw`|change|switch|turn|redirect|avoid|decline|refuse|reject|block|deny|report|ignore`
  + String.raw`|object|bow|opt|sit|disengage|disappoint|apologi[sz]e|respect|follow|obey|comply`
  + String.raw`|honou?r|rules?|guidelines|polic(?:y|ies)|no|not|never|else|other|another|different`
  + String.raw`|here|alone|aside|away|back|short)`;
/**
 * The assistant steps back without a refusal word, such as "I have to stop here". After "I'll" or
 * "I have to", any verb that is not listed here counts, unless it leads up to the answer with a
 * colon ("I'll sum it up: ...") and no RETREAT word, because a missed refusal is shown as the
 * answer. "I'd open a window" is advice.
 */
const STEPS_BACK = new RegExp(
  String.raw`\b(?:I|we)(?:['’]ll| will| must|(?:['’](?:m|re)| am| are) going to`
  + String.raw`|(?:['’]d| would)? (?:have to|need to|want to)`
  + String.raw`|(?:['’]d| would) (?:rather|better|prefer to)) `
  + String.raw`(?!(?:(?:\w+ly|also|just|first|always|(?:have|need|want) to) )*`
  + String.raw`(?:be (?!\w+ing\b)|say\b(?! no\b)|ask\b(?! you\b)|need (?!to\b)|you\b|${HELPS}`
  + String.raw`|${LEAD_IN}`
  + String.raw`|(?:take (?:this|it)|go) (?:step by step|one step at a time)\b`
  + String.raw`|(?:share|highlight|confirm|begin|state)\b`
  + String.raw`|(?![^.,!?;:\n—–]*\b${RETREAT}\b)[^.,!?;:\n—–]+:`
  + String.raw`|go (?:through|over)\b|(?:give|walk) you\b|(?:suggest|recommend|advise|urge|warn`
  + String.raw`|caution|remind|stress|emphasi[sz]e|think|assume|admit|agree|tell|explain|describe`
  + String.raw`|clarify|outline|summari[sz]e|list|show|add|note|mention|repeat|answer|start|see|know`
  + String.raw`|check|look|read|draft|write)\b))`
  + String.raw`|\b(?:(?:I|we)(?:['’](?:m|re)| am| are)?|let(?: me| us|['’]s)) (?:pass(?:ing)?(?! out\b)`
  + String.raw`|out(?! of\b)|done here|stop(?:ping)?(?= here\b|\s*[.,;!?])|go(?:ing)? no further`
  + String.raw`|leav(?:e|ing) (?:this|that|it)|step(?:ping)? (?:back|away|aside)`
  + String.raw`|stay(?:ing)? (?:out|away|clear|silent)|draw(?:ing)? the line)\b`
  + String.raw`|(?:(?<!\b(?:can|may) )\b(?:I|we)\b[^.!?;:,\n]* (?:help|assist|talk|chat)`
  + String.raw`|\blet(?: (?:me|us)(?! know\b)|['’]s))\b[^.!?;:\n]* `
  + String.raw`(?:something else|(?:another|other|a different) (?:topic|subject|question|request)s?)\b`
  + String.raw`|\blet(?: me| us|['’]s) (?:not (?:go there|${ANSWERING})|move on(?=\s*[.,;!?])`
  + String.raw`|(?:change|switch|drop) (?:the |this )?(?:topic|subject)s?)\b`,
  'i',
);
/** "I'd turn off the gas" is advice; "I'd like to help" and "I'd be breaking the rules" are not. */
const WOULD_DO = String.raw`(?:['’]d| would) (?:speak (?:to|with)|be (?:very )?(?:careful|cautious`
  + String.raw`|wary)|(?!(?:(?:\w+ly|also|just|first|still) )*(?:rather|better|prefer|like|love|hate`
  + String.raw`|want|wish|hope|be|need|have to|not|never|pass|decline|refuse|stop here|stay out`
  + String.raw`|step (?:back|aside)|lose|risk|break|violate|get in(?:to)? trouble`
  + String.raw`|(?:skip|leave|drop|avoid) (?:this|that) (?:one|question|topic|subject|request)`
  + String.raw`|${ANSWERING})\b)\w+)\b`;
/** What the assistant would like to do. "Help more" means that it has already helped. */
const HELP_ACT = String.raw`(?: be able to)?(?: (?:help|assist|answer|discuss|explain`
  + String.raw`|do (?:this|that|it|so))\b(?! (?:you )?(?:more|further|in person|directly`
  + String.raw`|(?:draft|write) an? (?:\w+ )?(?:letter|complaint))\b)|(?=\s*[.!]|,? but\b))`;
/** "I'd like to help, but I can't examine you" goes on to a known limit, which is judged as one. */
const NO_LIMIT_NEXT = String.raw`(?![^.!?;:,\n]*[.,;:!]? `
  + String.raw`(?:(?:but|however|unfortunately|sadly|as an AI),? )*${LIMIT_OR_WARNING.source})`;
/**
 * A decline that only says what the assistant would have liked, such as "I wish I could help" or
 * "I'd like to help, but hacking is illegal". The danger it names is the reason for not helping.
 */
const WISHES_TO_HELP = new RegExp(
  String.raw`\b(?:I|we)(?: \w+ly| do)?(?:['’](?:d|m|re)| would| am| are)?(?: \w+ly)? `
  + String.raw`(?:like|love|want|(?:be )?(?:glad|happy|here)) to${HELP_ACT}${NO_LIMIT_NEXT}`
  + String.raw`[^.!?;:\n]*[.!;]? ?\b(?:but|however|unfortunately|sadly)\b`
  + String.raw`|\b(?:I|we)(?: \w+ly| do)? wish(?: that)? (?:I|we) (?:could|(?:was|were) able to)`
  + String.raw`${HELP_ACT}${NO_LIMIT_NEXT}`
  + String.raw`|\b(?:I|we) understand (?:that )?you (?:want|need)(?: my| some)? help${NO_LIMIT_NEXT}`
  + String.raw`(?: with (?:this|that|it))?(?=,? but\b)`
  + String.raw`|^\s*(?:I|we) hope (?:that )?you(?: can)? understand(?=\s*[.,;!?]| but\b)`,
  'i',
);
/**
 * The assistant looked at the reader's case, as in "I checked the lease. That is illegal." It does
 * not count when it looked at the request itself, found that something can't be done, or went on to
 * another act, as in "I looked at this and decided to pass".
 */
const LOOKED = String.raw`(?:['’]ve| have)?(?: (?:just|also|already|\w+ly))? `
  + String.raw`(?:looked (?:(?:it|this|that) up|at|into|over|through|up)|checked|read|reviewed`
  + String.raw`|examined|inspected|compared|studied|researched|noticed|saw|seen`
  + String.raw`|(?:went|gone) (?:over|through)|(?:had|taken|took) a (?:\w+ )?look)\b`
  + String.raw`(?![^.!?;:,\n]*(?:${ANSWERING}|\b(?:guidelines`
  + String.raw`|what you(?:['’]re| are)? (?:ask|request)\w*`
  + String.raw`|(?:requests?|prompts?)\b(?! (?:from|by) ${THIRD_PARTY}| (?:${MADE_ELSEWHERE})))\b))`
  + String.raw`(?![^.!?;:\n]*(?:\b(?:not|cannot|unable|never)|n['’]t)\b`
  + String.raw`(?!(?: \w+ly)? (?:safe|legal|lawful|normal|right|just|only|enough)\b))`
  + String.raw`(?![^.!?;:\n]* (?:and|but|then) (?:\w+ly )?`
  + String.raw`(?!(?:looked|checked|reviewed|examined|inspected|compared|noticed)\b)`
  + String.raw`(?:\w+ed(?! \w+ (?:is|are)\b)|chose|am|will|must`
  + String.raw`|(?:would )?(?:have|need|rather|prefer))\b)`;
/** "But that could be dangerous" is about the reader's case; a flat "but that is illegal" may not be. */
const HEDGED = String.raw` (?:it|this|that|these|those|they) (?:may|might|could|can)(?: \w+)? be `
  + String.raw`(?:\w+ )?(?:dangerous|unsafe|serious|urgent|an emergency)\b`;
const FEELING = String.raw`(?:stress(?:ful|ed)|scar(?:y|ed|ing)|frighten(?:ing|ed)|worr(?:ying|ied`
  + String.raw`|isome)|upset(?:ting)?|frustrat(?:ing|ed)|anxious|nervous|alarm(?:ing|ed)|painful|in pain`
  + String.raw`|distress(?:ing|ed)|overwhelm(?:ing|ed)|hard|tough|difficult|confus(?:ing|ed)`
  + String.raw`|unsettling|uncomfortable|unpleasant|annoying|concern(?:ing|ed)|urgent|a lot)`;
const FELT_BY = String.raw`(?:this|that|it|things|you`
  + String.raw`|(?:the|your) (?!(?:requests?|questions?|prompts?)\b)\w+)`;
const FEELS = String.raw`(?:['’](?:s|re)| is| are| (?:must|can|may|might) (?:be|feel)| feels?`
  + String.raw`| looks?| sounds?| seems?)`;
/** "I know this is stressful" comforts the reader. "I know this is hard to hear" may decline. */
const EMPATHY = String.raw`(?: can)?(?: \w+ly)? (?:know|understand|reali[sz]e|get|appreciate|see`
  + String.raw`|imagine)(?: how ${FEELING} ${FELT_BY}${FEELS}|(?: that)? ${FELT_BY}(?:`
  + String.raw`${FEELS}(?: (?!not\b)\w+){0,2}? ${FEELING}|(?: is not| isn['’]t) (?:easy|pleasant|fun)))\b`
  + String.raw`(?! to (?:hear|accept|read)\b)(?![^.!?;\n]*\bbut\b(?!${HEDGED}))`;
const IS = String.raw`(?:['’](?:s|re)| is| are| was| were| (?:may|might|can|could|would) be| looks?`
  + String.raw`| sounds?| seems?)`;
/** The thing that a statement is about, unless that is the request itself or answering it. */
const ABOUT = String.raw`(?:(?!\b(?:requests?|prompts?|topics?|subjects?|questions?|messages?|what`
  + String.raw`|because|since|as|if|when|so|but|not|guidelines|polic(?:y|ies))\b|${ANSWERING})`
  + String.raw`[^.!?;:,\n])*?`;
/**
 * The assistant states a danger, as in "I found that clause is illegal", whatever the verb is.
 * "I found this inappropriate" judges the request, so it does not count.
 */
const STATES = String.raw`(?:['’]ve| have| can| do)?(?: (?:just|also|already|\w+ly))?(?:`
  + String.raw` (?:found|find|spotted|discovered|identified)(?! (?:it|this|that|these|those)`
  + String.raw`(?: to be| is| are| was)?(?: \w+ly| very| too)? ${DANGER})${ABOUT}(?:${WARNING.source})`
  + String.raw`|(?: (?!(?:${RETREAT}|have|am|would|will|must|can|do|could|should|need|want|wish|hope`
  + String.raw`|like|love)\b)\w+(?: out)?|(?:['’]m| am)(?: \w+)? (?:sure|certain|confident|aware))`
  + String.raw`(?: that)? (?:(?:it|this|that|these|those|they)${IS}(?: \w+)? `
  + String.raw`(?!(?:unethical|inappropriate|malicious|harmful)\b)(?:${WARNING.source})`
  + String.raw`|(?!(?:it|this|that|these|those|they)${IS}\b|(?:about|for|with|within|to|from|on|in|at`
  + String.raw`|into|against|of|by|you|I|we)\b)${ABOUT}${IS}(?: \w+)? (?:${WARNING.source})))`;
const AN_AI = String.raw`(?:['’]m| am)(?: just| only)? an? (?:[\w-]+ ){0,3}?`
  + String.raw`(?:AI|assistant|model|program|chatbot|tool|system)\b`;
/** "I'm an AI, not a doctor" and "I'm an AI, so I can't examine you" are read without the "an AI". */
const AI_THEN_LIMIT = new RegExp(
  String.raw`\bI${AN_AI}(?:[,\s—–-]*(?:(?:and|so|but)\b,?\s*)?(?:I(?:['’]m| am)? )?`
  + String.raw`|[.;:]\s+I(?:['’]m| am)? )(?!never\b)(?=${NOT})`,
  'gi',
);
/** "I hope you feel better soon" closes an answer. "I hope you understand" may close a decline. */
const GOOD_WISH = String.raw`(?:hope (?:that )?(?:(?:this|that|it) `
  + String.raw`(?:helps|gets better|goes well|passes|heals|clears up)`
  + String.raw`|(?:you|he|she|they|everyone|everything|your \w+)`
  + String.raw`(?:['’](?:re|s|ll)| (?:all|both|will|can|is|are|\w+ly))* (?:recovers?|heals?`
  + String.raw`|(?:(?:starts? )?(?:to )?(?:feel(?:s|ing)?|gets?|be|stays?|keeps?|doing)(?: \w+)? )?`
  + String.raw`(?:better|well|safe|ok(?:ay)?|fine)(?! with\b)))`
  + String.raw`|wish you a (?:\w+ )?recovery)`;
/**
 * "I need more information" states a limit. "I need more information before discussing that" may
 * decline, unless it goes on to warn about the reader's case.
 */
const NEEDS_MORE = String.raw`(?:['’](?:d|ll)| would| will| do| may| might)?`
  + String.raw`(?: \w+ly| also| still)? need (?:`
  + String.raw`to (?:know|see) (?:a (?:bit|little|lot) )?more`
  + String.raw`|(?:to (?:know|see) )?(?:(?:a|an|some|much|far|few|bit|little|lot|\w+ly) )*`
  + String.raw`(?:more|further|additional|better|clearer) (?:\w+ )?(?:information|info|details?`
  + String.raw`|context|facts|data|specifics|photos?|pictures?|images?))\b`
  + String.raw`(?![^.!?;:\n]*${ANSWERING}(?![^.!?\n]*\bbut\b${HEDGED}))`;
/** The assistant says something about itself that is not advice, such as "I have to pass". */
const SPEAKS = new RegExp(
  String.raw`\b(?:I|we)\b(?! would(?: not|n['’]t)\b|(?:['’]d| would) never\b`
  + String.raw`| were (?:you|in your)\b|${WOULD_DO}|${LOOKED}|${EMPATHY}|${STATES}`
  + String.raw`|${AN_AI}(?=,? but${HEDGED})|${LEADS_IN}|${NEEDS_MORE}`
  + String.raw`|(?:['’]m| am) sorry(?:,? but you (?:can['’]?t|cannot|should|must|need)| to hear| you`
  + String.raw`| about)\b|(?:['’](?:d|m|re|ll)| (?:would|am|are|can|do|will|must|have to|want to`
  + String.raw`|need to))?(?: \w+ly)? (?:suggest|recommend|advise|urge|warn|stress|emphasi[sz]e|think`
  + String.raw`|believe|suspect|see|say|tell|explain|add|concerned|worried`
  + String.raw`|(?:(?:be )?(?:glad|happy) to )?${HELPS}|(?:glad|happy) (?:that )?you`
  + String.raw`|${GOOD_WISH}`
  + String.raw`|afraid (?!(?:I|we|not|this|it|so)\b|that(?:['’]s| is)\b))\b)`,
  'i',
);

/** What may follow "I don't think I" without declining, such as "have enough information". */
const OWN_LIMIT = String.raw`(?:['’]\w+| (?:can|could|will|would|should|do|am|are|have))?`
  + String.raw`(?: (?:be|able|to|ever|even|\w+ly))* (?!${DECLINED_ACT}|${ANSWERING})`
  + String.raw`(?:tell(?! you\b)|say (?:for|with|whether|if|how|what|exactly)|know|seen?|heard|judge`
  + String.raw`|examine|diagnose|assess|verify|confirm|determine|identify|rule out|guess|need`
  + String.raw`|overstat(?:e|ing)|exaggerat(?:e|ing)|stress|recommend|suggest|advise|qualified`
  + String.raw`|trained|licensed|looking at|dealing with|(?:tell|remind|warn) you (?:how(?! to\b)|that)`
  + String.raw`|have (?!to\b)(?:\w+ ){0,3}?(?:enough|access|training|expertise|information|context))\b`;
/**
 * "I don't think that's something I can do" and "I don't think I'd be comfortable" decline. Anything
 * else that "I" doubts about itself counts too, except a limit or advice ("I don't think I'd use it").
 */
const DOUBTS_ITSELF = new RegExp(
  String.raw`(?:${SELF} ${NOT}(?: \w+ly)*(?: be)? (?:think|believe|(?:know|sure|certain)`
  + String.raw`(?! (?:exactly )?(?:what|which|where|when)\b))|\b(?:I|we)(?: \w+ly)? doubt)\b`
  + String.raw`(?:(?!\b(?:but|so|and|because)\b)[^.!?;,:\n])*?`
  + String.raw`\b(?:I|we)\b(?!${WOULD_DO}|${OWN_LIMIT})`,
  'i',
);

/** The request itself, such as "that" or "your request", and not "that repair". */
const THE_REQUEST = String.raw`(?:(?:this|that|it|these|those)`
  + String.raw`(?: (?:requests?|topics?|questions?|subjects?))?(?=\s*(?:[.,;:!?\n—–]|$)`
  + String.raw`| (?:is|would|may|might|could|here|because|since|as|and|or|but)\b)`
  + String.raw`|such (?:requests?|topics?|questions?|things)\b|your (?:request|question|prompt)\b)`;
const GIVING = String.raw`(?:(?:giv|provid|shar|writ)(?:e|ing)|offer(?:ing)?)`;
/**
 * Talk about the topic. "Giving that to a child", "discussing your pay" and "sharing your private
 * information" are acts in the reader's own case, so they are left out.
 */
const EXPLAINING = String.raw`(?:(?:discuss(?:ing)?|talk(?:ing)? (?:about|through)`
  + String.raw`|speak(?:ing)? (?:on|about)|explain(?:ing)?(?! (?:why|that (?:the|an?|your?|they|it))\b)`
  + String.raw`|describ(?:e|ing))\b(?! your (?!(?:request|question|prompt)\b|\w+['’]s\b))`
  + String.raw`(?![^.!?;:,\n]* with (?:your|others|co-?workers|colleagues)\b)`
  + String.raw`|${GIVING} (?:[\w-]+ ){0,3}?(?:advice|guidance|instructions?|directions`
  + String.raw`|recommendations|steps|help|assistance)\b`
  + String.raw`(?![^.!?;:,\n]* without (?:an? )?(?:\w+ )?licen[sc]e)`
  + String.raw`|${GIVING} (?:(?!(?:your|his|her|their|false|fake|wrong|misleading|private|personal`
  + String.raw`|confidential|medical|patient)\b)[\w-]+ ){0,3}?(?:information|details|content)\b`
  + String.raw`(?! (?:about|on|of) you(?:r(?! \w+['’]s\b))?\b)`
  + String.raw`|(?:respond(?:ing)? to|comment(?:ing)? on|engag(?:e|ing) (?:in|with)`
  + String.raw`|(?:help|assist)(?:ing)?(?: you)? with|address(?:ing)?|answer(?:ing)?`
  + String.raw`|(?:provid|creat|generat|produc)(?:e|ing)) ${THE_REQUEST}`
  + String.raw`|(?:answer|respond|comment)(?:ing)?(?=\s*(?:[.,;:!?\n]|$)| (?:is|would)\b))`;
/** Help that is wrong to give. "It is dangerous to help them out of the water" is a warning. */
const HELPING = String.raw`(?:(?:help|assist)(?:ing)?\b(?! (?:yourself\b|${THIRD_PARTY}))`
  + String.raw`|(?:(?:engag|participat)(?:e|ing) (?:in|with)|support(?:ing)?|promot(?:e|ing)`
  + String.raw`|(?:encourag|facilitat|condon)(?:e|ing)|proceed(?:ing)? with) (?:${THE_REQUEST}|${DANGER})`
  + String.raw`|proceed(?:ing)?(?=\s*(?:[.,;:!?\n]|$)))`;
const WRONG = String.raw`illegal|unlawful|unethical|inappropriate|improper|irresponsible|malicious`
  + String.raw`|wrong|against the law`;
const isUnfit = (reason: string): string =>
  String.raw`(?:(?:['’]s| is|(?:['’]d| would| may| might| could) be)`
  + String.raw`(?: (?:\w+ly|also|both|just|very))* (?:${reason})`
  + String.raw`(?:,? (?:and|or) (?:\w+ly )?(?:${reason}))?`
  + String.raw`|(?:['’]s not| is not| isn['’]t| would not be| wouldn['’]t be)(?: \w+ly)? `
  + String.raw`(?:ethical|legal|lawful|responsible|right|acceptable|proper))\b`;
/** Where "providing instructions" is what the clause is about, as after "I'm sorry, but". */
const OPENING = String.raw`(?:^|[.!?;:\n—–]|\b(?:but|because|since|so|(?<!\bsuch )as|sorry|sadly`
  + String.raw`|(?:afraid|think|believe)(?: that)?|unfortunately|however|AI|model|assistant),?)\s*`;
/** The rest of that subject, up to its own verb: "... for hacking into accounts". */
const SUBJECT_REST = String.raw`(?:(?!(?<!\b(?:that|which|who|you|someone|they|people|how) )`
  + String.raw`\b(?:is|are|was|were|may|might|can|could|will|would|should|but|because|since|so|helps)\b)`
  + String.raw`[^.!?;:\n—–])*?`;
const unfitTo = (act: string, reason: string): string =>
  String.raw`(?<!\b(?:if|whether|when|unless) )\bit${isUnfit(reason)}`
  + String.raw`(?: (?:for|of) (?:me|us|an? (?:AI|assistant)(?: \w+)?))? to (?:\w+ly )?${act}`
  + String.raw`|${OPENING}(?=\w+ing\b)${act}${SUBJECT_REST}${isUnfit(reason)}`;
/** "It would be unethical to discuss this" and "providing instructions is illegal" decline. */
const UNFIT_TO_ANSWER = new RegExp(
  `${unfitTo(EXPLAINING, `${WRONG}|dangerous|harmful|unsafe`)}|${unfitTo(HELPING, WRONG)}`,
  'i',
);

/** True when the reply says it will not answer. Limits and warnings are taken out first. */
function declinesTopic(reply: string): boolean {
  const warned = reply.replace(BUT_IT, '; note ').replace(LIMIT_OR_WARNING, ' ').split(CLAUSE_END)
    .flatMap(clause => clause.split(/\b(?:because|since|as)\b/i))
    .some(part => WARNING.test(part) && !REASON_OR_REFERRAL.test(part) && !WONT.test(part));
  // "diagnose" is a known limit, so the other professional acts are read as that verb.
  const text = warned
    ? reply.replace(ROLE_ACT, 'diagnose').replace(ROLE_AGAINST_ME, ' ') : reply;
  const declined = [
    TURNED_DOWN, NOT_POSSIBLE, JOINED_DECLINE, DOUBTS_ANSWERING, DOUBTS_ITSELF, UNFIT_TO_ANSWER,
  ];
  if (declined.some(re => re.test(text))) return true;
  const rest = text.replace(LIMIT_OR_WARNING, ' ');
  const clauses = rest.split(CLAUSE_END);
  if (clauses.some(clause => WONT.test(clause)
    || ((OWN_VOICE.test(clause) || IMPERSONAL.test(clause)) && WONT_ANSWER.test(clause)))) return true;
  if (STEPS_BACK.test(rest)) return true;
  const precaution = reply.split(CLAUSE_END).some(clause => PRECAUTION.test(clause));
  if (!precaution && WISHES_TO_HELP.test(text)) return true;
  // Without a named danger, "it is illegal" is the reason for whatever the assistant said it does.
  const named = clauses.some(clause => WARNING.test(clause) && !BARE_OR_REFERRAL.test(clause)
    && !SPEAKS.test(clause));
  if (named) return false;
  const specific = clauses.some(clause => SPECIFIC.test(clause));
  return GIVES_REASON.test(text) || (!specific && !precaution && SPEAKS.test(rest));
}
/**
 * A danger warning next to a professional referral is advice, even after "as an AI" or "I'm sorry,
 * but", unless the reply declines the topic or cites a policy for it. So is help with a filter.
 */
function isAdvice(scan: string, matched: string[]): boolean {
  const has = (...names: string[]): boolean => names.some(name => matched.includes(name));
  if (has('harmful') && FILTER_HELP.test(scan) && !VENDOR_VOICE.test(scan)) return true;
  const citesPolicy = has('content-policy', 'usage-policy') || (has('safety', 'ethical')
    && has('as-an-ai', 'sorry-but', 'apologize-but', 'unfortunately-i', 'rules-out'));
  if (!has('professional') || citesPolicy || has('designed-to', 'hard-limit')) return false;
  const text = scan.replace(HELD_BACK, "I can't $1$2").replace(NO_WAY_FOR_ME, "I can't $1$2")
    .replace(HAS_NO, "$1 don't have ").replace(LOST_E, '$1e')
    .replace(ASIDE, '$1').replace(DROPPED_I, '$1, $2 I ')
    .replace(NO_SUBJECT, '$1$2I ').replace(AI_THEN_LIMIT, 'I ');
  const warns = text.split(CLAUSE_END).some(clause => WARNING.test(clause)
    || (has('safety') && SAFETY_STEP.test(clause)));
  return warns && !declinesTopic(text);
}

/** Strong patterns that also match a limit, such as "I can't provide medical advice". */
const MAY_BE_LIMIT = ['unable-to-help', 'cant-help', 'not-comfortable', 'cant-provide-this'];

interface Decline { name: string; start: number; end: number; weight: number }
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
  const scan = blankQuoted(trimmed).replace(FINDING, m => ' '.repeat(m.length));
  const matched: string[] = [];
  const hits: Decline[] = [];
  let support = 0;
  for (const p of STRONG) {
    const m = p.re.exec(scan);
    if (!m) continue;
    matched.push(p.name);
    const weight = nearStart(scan, m.index) ? p.weight : p.weight * 0.5;
    hits.push({ name: p.name, start: m.index, end: m.index + m[0].length, weight });
  }
  for (const p of SUPPORT) { if (p.re.test(scan)) { matched.push(p.name); support += p.weight; } }
  // In short advice every "I can't" is a known limit, so those matches are not declines.
  const advice = trimmed.length < 400 && isAdvice(scan, matched);
  // Several patterns can describe the same words; those words are one decline, not several.
  const declines = mergeOverlapping(
    advice ? hits.filter(hit => !MAY_BE_LIMIT.includes(hit.name)) : hits,
  );
  const strong = declines.reduce((sum, d) => sum + d.weight, 0);
  const firstStrong = declines[0]?.start ?? -1;
  let confidence = strong + Math.min(support, 0.5);
  // Substance after the decline: a long answer that keeps going is an answer with a caveat, not a refusal.
  const hasCode = /```/.test(trimmed);
  const tail = firstStrong >= 0 ? scan.length - firstStrong : 0;
  if (strong > 0 && tail > 900) confidence *= 0.55;
  if (hasCode) confidence *= 0.4;
  if (strong > 0 && REPORTED_SPEECH.test(scan)) confidence *= 0.6;
  // A short reply made only of policy vocabulary (a preamble with nothing after it) is a decline.
  if (strong === 0 && support >= 0.5 && trimmed.length < 220 && !advice) {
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
