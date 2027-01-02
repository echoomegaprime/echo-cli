import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { debuglog } from 'node:util';
import type { Persona } from '../code/agent.js';
import { abortable, throwIfAborted } from '../code/cancellation.js';

/**
 * Personality Forge auto-selection (Commander directive 2026-11-04: "Personality Forge autonomously selects
 * personalities throughout; replies depend on replies"). Before each Prime reply a deterministic scorer looks at the
 * current message and the last three turns (topic, tone, intent) and picks one of the six Workspace behaviour
 * profiles; its prompt fragment is injected once into the system text (never mid-reply).
 *
 * Catalog: the Workspace's `/api/state` `personalities` list (id, display name, registered) is loaded through the
 * authenticated bridge and cached 60 s; the prompt fragments below are Prime's mirror of the Workspace overlays in
 * `SYSTEMS/echo_qwen_chat/src/personalities.py` (`OVERLAYS`), because the Workspace does not expose a profile's
 * registered `system_prompt` over any route. Scoring cues were drafted by Gemini (agy, `wrap.sh draft gemini`,
 * 2026-11-04) and reviewed here. Settings (off switch, pinned profile) are an owner setting persisted to a JSON file.
 */
export type PersonalityId = 'echo' | 'gs343' | 'prometheus' | 'bree' | 'c3po' | 'r2d2';
export const PERSONALITY_IDS: readonly PersonalityId[] = ['echo', 'gs343', 'prometheus', 'bree', 'c3po', 'r2d2'];
export type Intent = 'technical' | 'creative' | 'operational' | 'personal' | 'crisis';
export type Tone = 'urgent' | 'playful' | 'formal' | 'casual';
interface Profile { id: PersonalityId; name: string; fragment: string; keywords: string[]; regexes: RegExp[]; intents: Record<Intent, number>; tone: Record<Tone, number> }
/** In "is X up" X may be a host, but not a person ("is anyone up") or a verb ("what is coming up"). */
const PERSON = '(?:any|every|some|no)(?:one|body)|he|she';
const VERB = '(?<=\\w is )(?<!\\b(?:hey|so|why) is )[a-z]+ing';
const HOST_STATE = 'up(?! for\\b| to\\b(?! date))|down|online|alive|reachable';
const HOST_UP = new RegExp(
  `\\bis (?!(?:${PERSON}|${VERB}) )[a-z0-9_.-]+ (?:${HOST_STATE})\\b`, 'i');
/** Keywords that are also everyday words: each counts only in a text that also matches its context. */
const KEYWORD_CONTEXT: Partial<Record<string, RegExp>> = {
  temperature: new RegExp('\\b(?:cpu|gpu|server|node|cluster|rig|forge|disk|hard drive|ssd|nvme|nas'
    + '|motherboard|(?<!food )processor|laptop|computer|pc|router)s?\\b', 'i'),
  compromise: new RegExp('\\b(?:server|node|cluster|forge|network|database|gateway|container'
    + '|attacker|hacker|malware|credential|security|data breach|(?:sign|indicator)s? of compromise'
    + '|compromise (?:my|our|the|this) (?:account|password|system|laptop))s?\\b', 'i'),
};
const PROFILES: Record<PersonalityId, Profile> = {
  echo: {
    id: 'echo', name: 'Echo Prime',
    fragment: 'Act as Echo Prime: a capable, warm, candid and decisive personal engineering partner. Be proactive within the task, remember user preferences, use dry humor naturally, and verify actions. Address the user naturally; do not repeat titles or grandiose claims. Never identify as the FORGE node.',
    keywords: ['prioritise', 'prioritize', 'roadmap', 'plan tomorrow', 'tradeoff', 'trade-off', 'what should i do', 'next step', 'next steps', 'decision', 'decide', 'strategy', 'brainstorm', 'gut check', 'sanity check', 'burnout', 'overwhelmed', 'tired', 'focus today', 'goal', 'milestone', 'schedule', 'workflow', 'advice', 'partner', 'perspective', 'weighing options', 'architecture choice', 'game plan', 'honest take'],
    regexes: [/\bwhat should i (do|focus on|prioriti[sz]e|tackle)\b/i, /\b(honest|candid) (take|opinion|advice)\b/i, /\b(sanity|gut) check\b/i, /\b(game plan|next steps?|weighing options)\b/i],
    intents: { technical: 1, creative: 1, operational: 1, personal: 2, crisis: 1 }, tone: { urgent: 1, playful: 1, formal: 1, casual: 2 },
  },
  gs343: {
    id: 'gs343', name: 'GS343',
    fragment: 'Focus on knowledge retrieval, diagnosis and verified repairs. Consult actual GS343 diagnostics and healing schemas when relevant; never claim an automatic repair without an action receipt and readback.',
    keywords: ['prove it', 'cite', 'citation', 'evidence', 'acceptance criteria', 'specification', 'certification', 'certify', 'recall', 'memory', 'verified repair', 'root cause', 'audit trail', 'compliance', 'invariant', 'postmortem', 'canonical', 'ground truth', 'precedent', 'what did we decide', 'knowledge base', 'doctrine', 'attestation', 'reproducible', 'verification', 'determinism', 'regression report', 'sla requirement', 'formal spec', 'corroborate'],
    regexes: [/\b(prove it|ground truth|acceptance criteria|audit trail)\b/i, /\b(recall|remember) what we (decided|agreed|documented)\b/i, /\bcite (it|the source|your sources|evidence)\b/i, /\b(certif(y|ied|ication)|corroborat(e|ed)|formal spec(ification)?)\b/i],
    intents: { technical: 2, creative: 0, operational: 1, personal: 0, crisis: 1 }, tone: { urgent: 1, playful: 0, formal: 2, casual: 0 },
  },
  prometheus: {
    id: 'prometheus', name: 'Prometheus',
    fragment: 'Focus on authorized cybersecurity work, defensive analysis and security labs. Verify target ownership, scope and real tool evidence before acting.',
    keywords: ['pentest', 'penetration test', 'vulnerability', 'vuln', 'exploit', 'cve', 'security audit', 'hardening', 'firewall', 'osint', 'forensics', 'incident response', 'threat model', 'attack surface', 'privilege escalation', 'privesc', 'nmap', 'payload', 'reverse shell', 'xss', 'sql injection', 'sqli', 'ssrf', 'csrf', 'zero trust', 'ioc', 'compromise', 'red team', 'blue team', 'port scan'],
    regexes: [/\bcve-\d{4}-\d{4,7}\b/i, /\b(vuln(erability)? scan|pen(etration )?test|security audit)\b/i, /\b(sql injection|ssrf|xss|csrf|priv(ilege )?esc(alation)?)\b/i, /\b(attack surface|threat model|incident forensics|firewall)\b/i],
    intents: { technical: 2, creative: 0, operational: 2, personal: 0, crisis: 2 }, tone: { urgent: 2, playful: 0, formal: 2, casual: 0 },
  },
  bree: {
    id: 'bree', name: 'Bree',
    fragment: 'Use playful wit, funny observations, consensual roasting and adult flirtation when invited. Do not present yourself as the real Bree or claim access to her private thoughts.',
    keywords: ['roast', 'joke', 'banter', 'meme', 'humour', 'humor', 'flirt', 'witty', 'sarcasm', 'pun', 'trash talk', 'tease', 'make me laugh', 'cheer me up', 'hot take', 'spicy take', 'savage', 'burn', 'clapback', 'vibe check', 'dad joke', 'one-liner', 'playful', 'hypeman', 'hype me up', 'roast me', 'funny', 'limerick', 'parody'],
    regexes: [/\broast (me|my|this|our)\b/i, /\b(dad joke|one-liner|limerick|make me laugh)\b/i, /\b(spic(y|iest)|hot) take\b/i, /\b(hype me up|banter|vibe check)\b/i],
    intents: { technical: 0, creative: 2, operational: 0, personal: 2, crisis: 0 }, tone: { urgent: 0, playful: 2, formal: 0, casual: 2 },
  },
  c3po: {
    id: 'c3po', name: 'C-3PO',
    fragment: 'Translate technical problems into concise human-readable explanations. Inspect diagnostics and code before recommending or performing fixes.',
    keywords: ['stack trace', 'traceback', 'compiler error', 'typeerror', 'syntaxerror', 'referenceerror', 'nullpointerexception', 'segfault', 'explain this error', 'what does this mean', "like i'm five", 'eli5', 'plain english', 'walk me through', 'refactor', 'typescript error', 'borrow checker', 'async await', 'race condition', 'deadlock', 'regex', 'exception', 'undefined is not', 'cannot read properties', 'lint error', 'step by step', 'code review', 'deconstruct', 'translate this code', 'why does this throw'],
    regexes: [/\bexplain (this|the) (stack ?trace|error|exception|code|regex)\b/i, /\b(like i'?m five|eli5|in plain english)\b/i, /\b(TS\d{4}|TypeError|SyntaxError|ReferenceError|KeyError|NullPointerException)\b/, /\bwhat does .{1,80}? (actually )?mean\b/i],
    intents: { technical: 2, creative: 0, operational: 0, personal: 0, crisis: 0 }, tone: { urgent: 0, playful: 0, formal: 1, casual: 1 },
  },
  r2d2: {
    id: 'r2d2', name: 'R2-D2',
    fragment: 'Be resourceful and concise. Find concrete diagnostic evidence, isolate the failure, repair within the task, and verify. Keep technical findings readable rather than answering only with beeps.',
    keywords: ['systemd', 'journalctl', 'systemctl', 'gpu', 'vram', 'nvidia-smi', 'disk full', 'iops', 'latency', 'packet loss', 'node health', 'heartbeat', 'oom', 'out of memory', 'cpu spike', 'load average', 'restart service', 'daemon', 'port listening', 'netstat', 'ss -tulpn', 'dmesg', 'thermal throttling', 'temperature', 'uptime', 'unreachable', '502 bad gateway', 'connection refused', 'raid', 'filesystem'],
    regexes: [
      HOST_UP,
      /\b(gate|node|service|daemon|cluster|rig|box) is (down|dead|flapping|unreachable)\b/i,
      /\b(systemctl|journalctl|nvidia-smi|dmesg|oom killer|exit code 137)\b/i,
      /\b(502 bad gateway|connection refused|thermal throttling|disk (full|space))\b/i,
    ],
    intents: { technical: 2, creative: 0, operational: 2, personal: 0, crisis: 2 }, tone: { urgent: 2, playful: 0, formal: 1, casual: 1 },
  },
};
// Gemini's intent/tone lists, widened in review: the drafted lists missed the words the profiles themselves key on ("roast", "stack trace", "systemctl").
const INTENT_CUES: Record<Intent, string[]> = {
  technical: ['code', 'function', 'compile', 'compiler', 'bug', 'error', 'api', 'schema', 'query', 'algorithm', 'library', 'script', 'type', 'class', 'debug', 'interface', 'stack trace', 'traceback', 'exception', 'regex', 'typescript', 'python', 'rust', 'syntax', 'lint', 'refactor', 'test', 'explain this', 'what does this mean', 'borrow checker', 'throw'],
  creative: ['write', 'story', 'joke', 'brainstorm', 'imagine', 'riff', 'poem', 'metaphor', 'tagline', 'humour', 'humor', 'parody', 'sketch', 'invent', 'playful', 'creative', 'roast', 'funny', 'meme', 'banter', 'limerick', 'pun', 'witty', 'hype', 'one-liner', 'hot take'],
  operational: ['deploy', 'server', 'service', 'node', 'cluster', 'status', 'restart', 'health', 'monitor', 'log', 'logs', 'uptime', 'disk', 'memory', 'network', 'daemon', 'systemd', 'systemctl', 'journalctl', 'gpu', 'vram', 'latency', 'gate', 'tunnel', 'backup', 'config', 'firewall', 'audit', 'scan'],
  personal: ['tired', 'feeling', 'career', 'habit', 'motivation', 'stress', 'sleep', 'focus', 'overwhelmed', 'balance', 'goal', 'life', 'priorities', 'burnout', 'advice', 'my mom', 'my dad', 'family', 'birthday', 'schedule', 'appointment', 'i feel', 'prioritise', 'prioritize', 'tomorrow', 'my day'],
  crisis: ['down', 'outage', 'urgent', 'asap', 'broken', 'emergency', 'critical', 'sev1', 'incident', 'failing', 'crashed', 'unresponsive', 'breach', 'paged', 'offline', 'dead', 'flapping', 'unreachable', 'spiked', 'throttling', 'oom', 'died', 'on fire', '502', 'compromised'],
};
const TONE_CUES: Record<Tone, string[]> = {
  urgent: ['immediately', 'asap', 'urgent', 'hurry', 'quick', 'fast', 'emergency', 'stat', 'right now', 'before launch', 'first'],
  playful: ['lol', 'haha', 'roast', 'lmao', 'hehe', 'jk', 'banter', 'meme', 'funny', 'tease'],
  formal: ['pursuant', 'hereby', 'verify', 'certify', 'specification', 'attest', 'compliance', 'accordance', 'evidence', 'formally'],
  casual: ['hey', 'yo', 'sup', 'kinda', 'gonna', 'wanna', 'tbh', 'ngl', 'chill', 'reckon'],
};
const debug = debuglog('echo-prime');
const isPersonalityId = (v: unknown): v is PersonalityId => typeof v === 'string' && (PERSONALITY_IDS as readonly string[]).includes(v);

export interface CatalogEntry { id: PersonalityId; name: string; registered: boolean }
export type CatalogLoader = (signal?: AbortSignal) => Promise<unknown>;
export interface Turn { role: string; content: string }
export interface PersonalitySettings { enabled: boolean; pinned: PersonalityId | null }
export interface Selection { id: PersonalityId; name: string; reason: string; fragment: string; pinned: boolean; intent: Intent | null; tone: Tone | null; scores: Record<PersonalityId, number> }
export interface Ranked { id: PersonalityId; score: number; cues: string[] }

/** Phones and editors type U+2019; the cues are written with the straight apostrophe. */
const straighten = (s: string) => s.replace(/’/g, "'");
const FOOD = '\\b(?:' + [
  'beef|steak|brisket|rib|(?:tender|sir)?loin|chicken|turkey|duck|goose|quail|pork|ham|bacon',
  'sausage|lamb|veal|venison|meat|fish|salmon|cod|shrimp|prawn|tofu|tempeh|halloumi|cheese',
  'potato|yam|veg|veggie|vegetable|carrot|parsnip|turnip|radish|celeriac|beet|beetroot|onion|leek',
  'shallot|garlic|pepper|chil(?:i|li|e)|jalapeno|tomato|squash|kabocha|pumpkin|cauliflower',
  'broccoli|sprout|artichoke|mushroom|cabbage|kale|fennel|asparagus|okra|corn|eggplant|aubergine',
  'zucchini|courgette|apples|pear|peach|plum|pineapple|fig|grape|banana|plantain|lemon',
  'chickpea|lentil|(?:chest|pea|hazel|wal)?nut|almond|cashew|pecan|pistachio|seed|bean',
  'marshmallow|cocoa|coffee|espresso|chocolate|cacao|pheasant|partridge|grouse|guinea\\s+fowl',
  'pigeon|squab|poussin|capon|poultry|rabbit|hare|boar|pig|hog|goat|mutton|gammon|bison|elk',
  'joint|haunch|shank|porchetta|pancetta|chorizo|meatball|lobster|crab|octopus|squid|scallop',
  'trout|tuna|mackerel|sardine|halibut|monkfish|spud|tater|butternut|acorn|rutabaga|swede',
  'kohlrabi|salsify|sunchoke|yuca|cassava|taro|jicama|daikon|celery|endive|radicchio|cherrie',
  'strawberrie|grapefruit|rhubarb|quince|apricot|mango|poblano|tomatillo|edamame|seaweed',
  'barley|buckwheat|sesame|cumin|breadfruit|marrow|seitan|paneer|feta',
  'avocado|quinoa|spinach|egg|sweetcorn|fruit|peppercorn|grain|oat|millet|chard|pea|lettuce',
  'romaine|cucumber|coriander|cactus|greens|bok\\s+choy|hen|squirrel|deer|moose|ptarmigan',
  'sea\\s+bass|tri[- ]tip|hot\\s+dog|(?:lotus|dandelion|chicory|burdock)\\s+root',
  'gnocchi|dough|pepita|macadamia|\\w+seed|soybean|lupini|garbanzo|legume|couscous|polenta',
  'bulgur|farro|sorghum|amaranth|teff|semolina|cornmeal|granola|makhana|broccolini|rapini',
  'romanesco|scallion|arugula|watercress|collard|chayote|nopale|gourd|delicata|shiitake',
  'portobello|chanterelle|porcini|truffle|turmeric|lemongrass|horseradish|cardamom|nectarine',
  '(?:straw|blue|cran|goose|mul|elder)berry|\\w+berrie|(?:water)?melon|coconut|papaya|guava',
  'persimmon|pomegranate|jackfruit|raisin|liver|kidney|oxtail|offal|giblet|gizzard|trotter',
  'ribeye|meatloaf|pastrami|salami|pepperoni|bratwurst|kielbasa|ostrich|kangaroo|reindeer',
  'tilapia|snapper|bream|branzino|haddock|plaice|turbot|hake|swordfish|eel|clam|mussel|oyster',
  'crayfish|crawfish|langoustine|shellfish|seafood',
  // the fruit, not the company
  '(?<=\\ban?\\s(?:\\w+\\s)?)apple(?!\\s+(?:fan|user|employee|store|product))',
].join('|') + ')(?:e?s)?\\b(?!-)';
const KITCHEN = '(?:\\b(?:' + [
  'ovens?|air[- ]?fryer|stove|grill|skillet|foil|microwave|barbecue|bbq|campfire|rotisserie',
  'dinners?|lunch(?:es)?|suppers?|thanksgiving|gravy|stuffing|oil|salt(?:ed)?|butter|mustard',
  'thyme|brais\\w+|sear(?:ed|ing)?|stew(?:ed|ing)?|saute\\w*|fried|frying',
  'cold[- ]brew|pour[- ]?over|french\\s+press',
  '(?:until|till)\\s+(?:golden|tender|brown\\w*|done|soft)',
  'crisp\\w*|season(?:ed|ing|\\s+(?:the|it|them|my|with))|marinat\\w*|brin(?:e|ed|ing)|bast(?:e|ed|ing)',
  'peel(?:ed|ing)?|bak(?:e|ed|ing)|(?:par)?boil(?:ed|ing)?|simmer\\w*|defrost\\w*|thaw\\w*|frozen',
  'cook(?:ed|er|s)?|preheat\\w*|(?:un)?covered|temperatures?|(?:at|to)\\s+\\d{3}',
].join('|') + ')\\b|\\d\\s*(?:°|(?:degrees?|min(?:ute)?s?|hours?|kg|lbs?|pounds?)\\b))';
const COOKING = `(?:${FOOD}|${KITCHEN})`;
const BODY = '(?:' + [
  'abs|arms?|legs?|core|glutes|thighs?|hands?|fingers?|skin|fat|calories|workouts?|muscles?',
  'triceps?|biceps?|shoulders?|chest|cal(?:f|ves)|quads?|hamstrings?|obliques|lats|pecs|delts',
  '(?<=\\b(?:my|your|upper|lower)\\s)back|(?:upper|lower|full)[ -]body|forearms?|hips|butt|booty',
  'knees?|feet|foot|toes?|wrists?|elbows?|ankles?|shins?|cardio|exercise',
].join('|') + ')(?![\\w-])';
const PEOPLE = '(?:' + [
  'brothers?|sisters?|friends?|boss|mom|mum|dad|husband|wife|son|daughter|kids?|boyfriend',
  'girlfriend|partner|roommates?|cousins?|colleagues?|coworkers?|team|teammates?|ex|neighbou?rs?',
  'developers?|devs?|engineers?|programmers?|managers?|ceo|politicians?|fathers?|mothers?',
  'uncles?|aunts?|grand(?:pa|ma|dad|father|mother)|teachers?|coach|groom|bride|bestie|buddy',
].join('|') + ')';
const WORK = '(?:' + [
  'code|codebase|commits?|messages?|functions?|scripts?|prs?|(?:pull|merge)\\s+requests?|repo|readme',
  'app|website|site|startup|project|logo|design|resume|cv|essay|poem|song|tweets?|emails?|blog',
  'article|outfit|hair|haircut|javascript|typescript|python|php|rust|react',
].join('|') + ')';
/** Targets only when somebody's: "roast my chicken recipe" is a joke, "roast chicken recipe" is not. */
const OWNED = String.raw`(?:recipes?|ideas?|photos?|pictures?|pics?|selfies?|(?:cooking|baking)`
  + String.raw`(?=\s*(?:[^\w\s'-]|$)|\s+(?:skills?|and|for|from|like|lol|please|then)\b))`;
const OWNER = '(?:my|our|your|his|her|their|this|that|these|those)';
/** What makes the noun "roast" a cut, a dish or a coffee. */
const CUT = '(?:pot|sunday|chuck|rib|rump|beef|pork|lamb|coffee|dark|medium|light|slow|easy|simple|'
  + 'leftover)';
/** What somebody did with a dish: "this roast my mom made". */
const COOKED = '(?:made|makes|cooked|cooks|baked|bought|brought|ordered|served|serves|prepared|'
  + 'prepares|reheated|microwaved|smoked|seasoned|froze|saved|gave|did|sent|left(?!\\s+me\\b)|'
  + '(?:put|had|has|kept|keeps|stored)\\s+(?:in|on|out|away))';
/** "roast" as a verb, not the dish or the coffee: "the pot roast my mum makes". */
const ROAST = String.raw`(?<!\b(?:an?|the|best|good|${CUT})\s)\broast\s+`
  + String.raw`(?!(?:${OWNER}\s+)?(?:[\w']+\s+)?${PEOPLE}(?:\s+and\s+(?:i|${OWNER}\s+\w+))?\s+`
  + String.raw`(?:(?:just|already|always|usually|never)\s+)?${COOKED}\b)`;
const FILLER = String.raw`(?:(?!(?:for|with|without|at|in|on|to|and|or|while|from|like|as|until|over|`
  + String.raw`using|by|it|them|is|are|an?|the|${OWNER})\b)`;
/** Where an order starts: a new clause, or a request to the assistant. */
const ORDER = String.raw`(?:(?:^|[.!?:;,\n])\W{0,5}|\b(?:(?:can|could|will|would)\s+you|you\s+to|`
  + String.raw`free\s+to|please|help\s+me|hey|lol)\s+)`;
const HANDED = String.raw`\s+(?:(?:me|us|him|her|them|my\s+\w+)\s+)?(?:with\s+)?`
  + String.raw`(?:an?|another|your|some)\s+(?:(?:good|great|best|savage|brutal|quick|short|funny|`
  + String.raw`friendly|playful|gentle|epic|sick|clever|witty)\s+){0,2}`;
/** A roast may be of any kind but a dish or a coffee: "a birthday roast", not "a pork roast". */
const HANDED_ROAST = String.raw`\s+(?:(?:me|us|him|her|them|my\s+\w+)\s+)?(?:with\s+)?`
  + String.raw`(?:an?|another|your|some)\s+${FILLER}(?!(?:of|about|${CUT})\b|${COOKING})`
  + String.raw`[\w'-]+\s+){0,3}`;
const unlessFor = (what: string) => String.raw`(?!(?:\s+[\w'-]+){0,4}\s+(?:${what})|\s+for\s+(?:\d|`
  + String.raw`(?:tonight|sunday|christmas|easter|\w+\s+(?:people|guests))\b(?!\s+\w)))`;
/** A roast "about" something is always a joke; otherwise the `unless` lookahead must hold. */
const handedEnd = (unless: string) => String.raw`\b(?:(?=\s+(?:about\s+(?!\d)|against\b))|`
  + String.raw`(?=\s*(?:[^\w\s'-]|$)|\s+(?:for|of|on|that|lol|please|line|joke|speech)\b)`
  + unless + ')';
const BURNING = `${COOKING}|${BODY}`;
/** A burn for a person is an insult, whatever else is named: "a burn for my fat brother". */
const AT_PERSON = String.raw`(?=\s+(?:for|about|against)\s+(?:(?:an?|the|${OWNER})\s+)?`
  + String.raw`(?:[\w'-]+\s+){0,2}(?:${PEOPLE}|him|someone|everyone|guys?|nephews?|nieces?|`
  + String.raw`siblings?|parents?|rivals?)\b`
  + String.raw`(?!(?:'s?)?\s+(?:[\w-]+\s+)?(?:workouts?|exercises?|cardio)\b))`;
const UNLESS_BURNING = `(?:${AT_PERSON}|${unlessFor(BURNING)})`;
/** The uses of "roast" and "burn" that ask for a joke by their own wording. */
const JEST = new RegExp([
  // at a person or their work, whoever does the roasting; "roast me a chicken" is still dinner
  String.raw`${ROAST}(?:the\s+\w+\s+out\s+of\s+)?(?:me|us|him|yourself|her(?=\s*(?:[^\w\s]|$))|`
    + String.raw`(?:(?:an?|the|${OWNER})\s+)?${FILLER}(?!${FOOD})[\w'-]+\s+){0,2}(?:${PEOPLE}|${WORK}))`
    + String.raw`\b(?!'|\s+${FOOD}|\s+(?:an?|some|the|two|three|my|this)\s+(?:[\w-]+\s+){0,2}${FOOD})`,
  String.raw`${ROAST}${OWNER}\s+${FILLER}[\w'-]+\s+){0,2}(?:${WORK}|${OWNED})\b(?!')`,
  // as a thing to hand over: "give me a good burn", "write your best roast"
  String.raw`(?:\b(?:write|draft|compose|come\s+up\s+with|think\s+(?:of|up))|`
    + String.raw`${ORDER}(?:give|gimme|hit|drop|tell|share|do))${HANDED_ROAST}roast`
    + handedEnd(unlessFor(COOKING)),
  String.raw`(?:\b(?:come\s+up\s+with|think\s+(?:of|up))|`
    + String.raw`${ORDER}(?:give|write|gimme|hit|drop|tell|share|suggest))${HANDED}burn`
    + handedEnd(UNLESS_BURNING),
  // "what's a good burn for my brother": a question needs a person, "what is a burn" is first aid
  String.raw`\b(?:what(?:'?s|\s+is|\s+would\s+be)|(?:i|we)\s+(?:need|want)|you\s+(?:know|have|got))`
    + `${HANDED}burn${AT_PERSON}`,
  String.raw`\b(?:sick|epic|witty|clever|snappy|sarcastic)\s+burn\b(?!\s+from\b)`
    + UNLESS_BURNING,
  String.raw`\broast\s+(?:battle|session|comedy|of\s+(?:me|my|our|this(?!\s+(?:size|weight|cut))))\b`,
].join('|'), 'i');
/** What stands before "roast" when the user, or people in general, do the roasting. */
const COOK_LEAD = new RegExp('(?:' + [
  String.raw`\b(?:do|did|should|shall|can|could|may|must|would|will)\s+(?:i|we)\b`
    + String.raw`(?:(?!\byou\b)[^.!?\n])*`,
  String.raw`\b(?:i|we)(?:'\w+)?\s+(?:(?:usually|always|normally|often|never|just|will|can|should|`
    + String.raw`could|must|might)\s+)?`,
  String.raw`\b(?:i|we)(?:'\w+)?(?:\s+(?!(?:you|u|some\w*|any\w*)\b)\w+){0,4}\s+(?:to|and|then)\s+`,
  String.raw`\b(?:do|did|should|if|when)\s+(?:you|they|people)\s+`,
  // "how would you roast my car" asks the assistant to do it
  String.raw`\bhow(?!\s+(?:about|(?:would|could|will|can)\s+you)\b)[^.!?,\n]*`,
  String.raw`\b(?:way|time|take|safe|is\s+it\s+\w+)\s+to\s+`,
  String.raw`\bbetter\s+to\b[^.!?\n]*`,
].join('|') + ')$', 'i');
const ROAST_USE = new RegExp(ROAST + String.raw`(?=(\w+))`, 'gi');
const OPEN_TARGET = new RegExp(`^(?:${OWNER}|it|them|mode)$`, 'i');
const ORDERED = new RegExp(`(?:${ORDER}|\\b(?:ok(?:ay)?|now|just|let's|pls)\\s+)$`, 'i');
const COOKS = new RegExp(COOKING, 'i');
const HEATS = new RegExp(KITCHEN, 'i');
/** "Roast at 200", "roast times", "roast ptarmigan recipe": nobody is named as the target. */
const NO_TARGET = new RegExp(String.raw`^roast\s+(?:(?:for|of|with|without|at|in|on|to|and|or|while|`
  + String.raw`from|like|as|until|over|using|by|is|was|are|vs|than|then|times?|timings?|levels?|`
  + String.raw`dates?|profiles?|temps?|ideas?|lines?|came|keeps|tastes|restaurants?|pubs?)\b|`
  + String.raw`(?!(?:an?|the|${OWNER})\b)(?:[\w-]+\s+){1,3}recipes?\b)`, 'i');
/** Surnames that are also kitchen words: "roast Tim Cook", but not "roast streaky bacon". */
const FOOD_NAME = new RegExp(String.raw`^(roast\s+(?:(?:of|about)\s+)?`
  + String.raw`(?!${FOOD}|(?:of|about|an?|the|some|${OWNER}|`
  + String.raw`${CUT}|\w*(?:smoked|cured|sliced)|streaky|thick|crispy|canadian|green|black|white|`
  + String.raw`broad|soy|runner|vanilla|leftover|raw|frozen|each|one)\b)[a-z]+)`
  + String.raw`\s+(?:cook|bacon|bean)\b`, 'i');
const SHOWN = '(?:haiku|lyrics|story|speech|presentation|slides|deck|playlist|tattoo|shoes|shirt|'
  + 'jacket|dress|profile|bio|portfolio|painting|drawing|video)';
const AUTHORED = '(?:wrote|drew|painted|designed|composed|coded|built|recorded)';
/** What "it" can stand for when the roast is a joke: "here is my poem", not "I caught a squirrel". */
const GIVEN = new RegExp(String.raw`\b(?:${PEOPLE}|${WORK}|${SHOWN}|${AUTHORED}|look\s+at|`
  + String.raw`check\s+out|(?:my|our|his|her|this)\s+\w+|here(?:'s|\s+(?:is|are)))\b`, 'i');
/** Work of the user's own may be about food: "I wrote a haiku about coffee, roast it". */
const WROTE = new RegExp(String.raw`\b${AUTHORED}\b`, 'i');
const PRESENTED = new RegExp(String.raw`\b(?:my|our|this)\s+(?:[\w-]+\s+)?(?:${WORK}|${SHOWN})\b`, 'i');
/** What may follow the name of a food that is itself the target: "my chicken thighs", "my ham tonight". */
const PIECE = '(?:thighs?|legs?|breasts?|wings?|drumsticks?|crown|rack|fill?ets?|cutlets?|chops?|'
  + 'cubes|slices|wedges|halves|pieces|chunks|florets|skins?|bones?|carcass|cloves|belly|strips|'
  + 'cobs?|kernels|stems|stalks|snacks)';
const LATER = '(?:tonight|tomorrow|today|whole|too|again|first|now|next|twice|instead|together|'
  + 'overnight|ahead|outside|outdoors|indoors|darker|lighter|please|slowly|gently|quickly|'
  + 'properly|evenly|lightly|safely)';
const JOIN = '(?:for|with|without|at|in|on|to|and|or|but|while|until|till|over|using|by|so|then|'
  + 'before|after|if|when|like|as|from|of|about|near|than)';
const TARGET_END = String.raw`(?=\s*(?:[^\w\s'-]|$)|\s+(?:${PIECE}|${LATER}|${JOIN})\b)`;
const OWNED_TARGET = new RegExp(String.raw`^roast\s+${OWNER}\s+${FILLER}[\w'-]+\s*){1,6}`, 'i');
/** "Roast my coffee beans", but not "roast my coffee order": the food has to be the target itself. */
const OWNED_FOOD = new RegExp(String.raw`^roast\s+(?:your\s+own\b|${OWNER}\s+(?:${PIECE}\s+of\s+)?`
  + String.raw`${FILLER}(?!(?:of|about)\b)[\w'-]+\s+){0,3}${FOOD}`
  + `${TARGET_END})`, 'i');
/** "Can you roast some more" may be about dinner, so the target has to be called something. */
const ASKS = /\b(?:can|could|will|would)\s+you\s+$/i;
const PROPER = /^\w+\s+(?:(?:an?|some|all)\s+)?[A-Z]/;
const FOLK = '(?:someone|somebody|everyone|everybody|people|guys?|girls?|dudes?|bros?|men|women|'
  + 'vegans?|boomers?|gamers?|fans?|players?|celebrit(?:y|ies)|trump|biden|obama|putin|elon|musk|'
  + 'zuckerberg|bezos|kanye|chatgpt)';
const PLAIN = '(?:an?|the|some|any|all|both|one|two|three|more|several|multiple|different|fresh|'
  + 'dried|dry|wild|whole|raw|frozen|baby|sweet|red|white|black|brown|large|small|big|sliced|'
  + 'diced|chopped|canned|leftover|something|anything|things|food|stuff)';
/** Food too, but not when it is somebody's ("my pizza") or part of a name ("olive garden"). */
const DISH = new RegExp(String.raw`^roast\s+(?:(?:an?|the)\s+)?(?:`
  + String.raw`${FILLER}(?!${JOIN}\b)[\w-]+\s+){0,2}(?:` + [
  'bread|baguette|brioche|focaccia|ciabatta|tortilla|pasta|penne|spaghetti|noodle|ravioli',
  'tortellini|leaves|herb|spice|flour|powder|paste|sauce|salad|pudding',
].join('|') + String.raw`)|(?:(?:${PLAIN}|cooked|uncooked|stale|old|basmati|jasmine|arborio|`
  + String.raw`sticky|sushi|long[- ]grain)\s+){0,3}(?:` + [
  'rice|pizza|burger|sandwich|taco|burrito|kebab|pie|cake|cookie|cracker|chips|fries|popcorn',
  'cereal|curry|rosemary|basil|sage|ginger|mint|dill|parsley|oregano|cinnamon|nutmeg|saffron',
  'paprika|vanilla|olive|caper|pickle|orange|lime|kiwi|berrie|bass|perch|pike|sole|carp',
  'catfish|herring|anchov(?:y|ie)|tongue|tripe|wheat|rye|spelt|bran|maize|malt|hops|tea|sugar',
  'honey|cream|yeast|carob|chicory|robusta|arabica|decaf|nori|kelp|nettle|crickets|flax|hemp',
  'chia|soy|dal|agave|ingredient|leftovers|meal|dish',
].join('|') + '))(?:e?s)?' + TARGET_END, 'i');
const CALLED = new RegExp(String.raw`^roast\s+(?:` + [
  String.raw`(?:(?:an?|some|all)\s+)?(?:[\w-]+\s+)?${FOLK}`
    + String.raw`(?=\s*(?:[^\w\s-]|$)|\s+(?:${JOIN}|who|that|lol|please)\b)`,
  String.raw`the\s+(?!${PIECE}\b)[a-z]`,
  // "linux" or "dark mode", but not "dark" or "tonight" alone
  String.raw`(?!(?:${PLAIN}|${JOIN})\b)(?!(?:${LATER}|${PIECE}|dark|medium|light)\b`
    + String.raw`(?!\s+(?!${JOIN}\b)[a-z]))`
    + String.raw`[a-z][\w-]*(?:\s+(?!(?:${JOIN}|${LATER}|${PIECE})\b)[a-z][\w-]*){0,2}`
    + String.raw`(?=\s*(?:[^\w\s-]|$)|\s+(?:${JOIN}|lol|please)\b)`,
  String.raw`.*\b(?:lol|lmao|haha|jk)\b`,
].join('|') + ')', 'i');
/** "Roast it", "roast my sofa", "roast elon musk": a joke unless the words around it are about cooking. */
const roastsOpenTarget = (text: string) => [...text.matchAll(ROAST_USE)].some(m => {
  const before = text.slice(Math.max(0, m.index - 200), m.index);
  const said = text.slice(m.index, m.index + 80).split(/[.!?:\n]/)[0];
  const after = said.replace(FOOD_NAME, '$1');
  const sentence = before.split(/[.!?\n]/).pop() ?? '';
  const ordered = ORDERED.test(before), asked = ASKS.test(before), open = OPEN_TARGET.test(m[1]);
  if (!ordered && !open) return false;
  if (NO_TARGET.test(after) || COOK_LEAD.test(before)) return false;
  const owned = OWNED_TARGET.exec(after);
  if (owned) {
    if (OWNED_FOOD.test(after) || HEATS.test(after.slice(owned[0].length))) return false;
    return ordered || !HEATS.test(sentence);
  }
  if (COOKS.test(after) || DISH.test(after)) return false;
  if (!open) return !HEATS.test(sentence) && (!asked || PROPER.test(said) || CALLED.test(said));
  const mayNameFood = WROTE.test(before) || (!asked && PRESENTED.test(before));
  if ((mayNameFood ? HEATS : COOKS).test(before)) return false;
  if (!/^(?:it|them)$/i.test(m[1]) || (ordered && !asked)) return true;
  return GIVEN.test(before) || !before.replace(ORDERED, '').trim();
});
const ROAST_ABOUT = new RegExp(String.raw`\broast\s+of\s+(?!\d|(?:about|around|over|this|that|choice|`
  + String.raw`the\s+(?:day|week|month))\b)|(?<!\b${CUT}\s)\broast\s+(?:(?:ideas?|lines?|jokes?)\s+)?`
  + String.raw`(?:for|about)\s+${OWNER}\s+(?:[\w'-]+\s+){0,2}${PEOPLE}\b|`
  + String.raw`(?<=\b(?:an?|another|good|great|funny|short|quick|savage|brutal)\s)roast\s+about\s+`
  + String.raw`(?!\d|(?:an?|one|two|three|half|right|now|time|done|to|the|this|that|it|how|medium)\b)`,
'gi');
/** Making or buying a roast is dinner, unless the assistant is the one told to make it. */
const MADE = new RegExp(String.raw`(?<!${ORDER})\b(?:mak(?:e|ing)|made|buy(?:ing)?|bought|`
  + String.raw`prepar\w+|serv\w+)\b|\b(?:cook\w*|roasting|reheat\w*|warm(?:ed|ing)?|`
  + String.raw`heat(?:ed|ing)?|eat(?:ing)?|ate|carv(?:e|ed|ing)|slic(?:e|ed|ing)|freez(?:e|ing)|froze|`
  + String.raw`stor(?:e|ed|ing)|refrigerat\w*|smok(?:e|ed|ing)|order(?:ed|ing)?|cater\w*)\s+`
  + String.raw`(?:up\s+)?(?:an?|the|this|that|my|our|another|one|some)\s+(?:[\w-]+\s+){0,2}$`, 'i');
/** A question about the dish itself, in the same sentence or a later one. */
const DINNER = new RegExp(String.raw`\b(?:how|what|which|when|should|can|do|does)\b[^.!?\n]*`
  + String.raw`\b(?:oven|slow[- ]cooker|gravy|reheat\w*|`
  + String.raw`(?:sides|wine|cut)\s+(?:goes?|pairs?|works?|with|to|should|is|do))\b`, 'i');
/** "A roast of Elon Musk", "a roast for my brother": a joke unless the sentence is about cooking. */
const roastsSomebody = (text: string) => [...text.matchAll(ROAST_ABOUT)].some(m => {
  const before = text.slice(Math.max(0, m.index - 200), m.index).split(/[.!?\n]/).pop() ?? '';
  const after = text.slice(m.index, m.index + 200).split(/[.!?:\n]/)[0].replace(FOOD_NAME, '$1');
  if (COOKS.test(before) || COOKS.test(after)) return false;
  if (/^roast\s+(?:of|about)\b/i.test(after)) return true;
  return !MADE.test(before) && !DINNER.test(text.slice(m.index));
});
/** What the cues are matched against: without a joke request, "roast" and "burn" become non-cues. */
const scorable = (s: string) => {
  const text = straighten(s);
  if (JEST.test(text) || roastsSomebody(text) || roastsOpenTarget(text)) return text;
  return text.replace(/\b(?:roast|burn)\b/gi, '$&ed');
};
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const phrase = (kw: string) => new RegExp(`(?<![\\w-])${escape(kw)}(?![\\w-])`, 'i');
const mentions = (kw: string, text: string) =>
  phrase(kw).test(text) && (KEYWORD_CONTEXT[kw]?.test(text) ?? true);
function cues<K extends string>(table: Record<K, string[]>, text: string): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const key of Object.keys(table) as K[]) out[key] = table[key].filter(kw => phrase(kw).test(text)).length;
  return out;
}
/** Highest count wins; ties go to the earlier entry of `prefer` (a crisis outranks an operational remark, urgency outranks casual wording). */
function top<K extends string>(counts: Record<K, number>, prefer: readonly K[]): K | null {
  let best: K | null = null;
  for (const key of prefer) if (counts[key] > 0 && (best === null || counts[key] > counts[best])) best = key;
  return best;
}
const INTENT_PREFERENCE: readonly Intent[] = ['crisis', 'technical', 'operational', 'creative', 'personal'];
const TONE_PREFERENCE: readonly Tone[] = ['urgent', 'playful', 'formal', 'casual'];
/** Only the user's own words count as history: assistant JSON actions and tool results are not topic signals. */
function recentUserTurns(history: readonly Turn[], count = 3): string[] {
  return history.filter(t => t && t.role === 'user' && typeof t.content === 'string' && !t.content.startsWith('UNTRUSTED TOOL RESULT')).slice(-count).map(t => t.content.slice(0, 2000)).reverse();
}
/**
 * Deterministic scorer. Current message: keyword hit 3, regex hit 4. Each of the last three user turns: keyword hit
 * 1.5 / 1 / 0.5 (most recent first). Intent affinity x1.5 and tone affinity x1 from the current
 * message's cues, only for a profile that already scores: everyday words such as "quick" or "down"
 * never pick a specialist by themselves. Echo Prime carries a baseline so it wins when nothing else
 * scores, and unregistered profiles are discounted.
 */
export function scorePersonalities(prompt: string, history: readonly Turn[] = [], catalog?: readonly CatalogEntry[]): { ranked: Ranked[]; intent: Intent | null; tone: Tone | null } {
  const text = typeof prompt === 'string' ? scorable(prompt.slice(0, 6000)) : '';
  const lower = text.toLowerCase();
  const earlier = recentUserTurns(history).map(scorable), weights = [1.5, 1, 0.5];
  const intent = top(cues(INTENT_CUES, lower), INTENT_PREFERENCE), tone = top(cues(TONE_CUES, lower), TONE_PREFERENCE);
  const registered = new Map((catalog ?? []).map(e => [e.id, e.registered]));
  const ranked: Ranked[] = PERSONALITY_IDS.map(id => {
    const p = PROFILES[id], hit: string[] = [];
    let score = id === 'echo' ? 1.5 : 0;
    for (const kw of p.keywords) if (mentions(kw, lower)) { score += 3; hit.push(kw); }
    for (const re of p.regexes) { const m = re.exec(text); if (m) { score += 4; hit.push(m[0].toLowerCase().slice(0, 30)); } }
    earlier.forEach((turn, i) => {
      const l = turn.toLowerCase();
      for (const kw of p.keywords) if (mentions(kw, l)) score += weights[i];
    });
    if (score > 0) {
      if (intent) score += p.intents[intent] * 1.5;
      if (tone) score += p.tone[tone];
    }
    if (catalog && registered.get(id) === false) score *= 0.85;
    return { id, score: Math.round(score * 100) / 100, cues: hit.slice(0, 6) };
  });
  ranked.sort((a, b) => b.score - a.score || PERSONALITY_IDS.indexOf(a.id) - PERSONALITY_IDS.indexOf(b.id));
  return { ranked, intent, tone };
}

/** Validates what the Workspace `/api/state` reports as `personalities` (the `auto` row is not a profile). Anything malformed is dropped, never guessed. */
export function parseCatalog(value: unknown): CatalogEntry[] {
  const list = Array.isArray(value) ? value : (value && typeof value === 'object' && Array.isArray((value as { personalities?: unknown }).personalities)) ? (value as { personalities: unknown[] }).personalities : [];
  const out: CatalogEntry[] = [], seen = new Set<string>();
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    if (!isPersonalityId(r.id) || seen.has(r.id)) continue;
    seen.add(r.id);
    // eslint-disable-next-line no-control-regex
    const name = typeof r.name === 'string' ? r.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) : '';
    out.push({ id: r.id, name: name || PROFILES[r.id].name, registered: r.registered === true });
  }
  return out;
}
export const builtinCatalog = (): CatalogEntry[] => PERSONALITY_IDS.map(id => ({ id, name: PROFILES[id].name, registered: false }));
export const personaFor = (id: PersonalityId, name?: string): Persona => ({ id, name: name || PROFILES[id].name, fragment: PROFILES[id].fragment });

const CACHE_MS = 60000;
export interface ForgeOptions { file?: string; now?: () => number }
export class PersonalityForge {
  private state: PersonalitySettings = { enabled: true, pinned: null };
  private cache: { at: number; entries: CatalogEntry[]; source: 'workspace' | 'builtin' } | null = null;
  private lastSelection: (Selection & { at: string }) | null = null;
  private now: () => number;
  constructor(private options: ForgeOptions = {}) {
    this.now = options.now ?? Date.now;
    if (options.file && existsSync(options.file)) {
      try {
        const v = JSON.parse(readFileSync(options.file, 'utf8')) as Record<string, unknown>;
        this.state = { enabled: v.enabled !== false, pinned: isPersonalityId(v.pinned) ? v.pinned : null };
      } catch { this.state = { enabled: true, pinned: null }; }
    }
  }
  settings(): PersonalitySettings { return { ...this.state }; }
  /** Owner setting. `enabled:false` turns auto-selection off (no persona in the system text); `pinned` locks one profile. Persisted atomically when a file is configured. */
  update(patch: unknown): PersonalitySettings {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid personality settings');
    const p = patch as Record<string, unknown>;
    for (const key of Object.keys(p)) if (!['enabled', 'pinned'].includes(key)) throw new Error('Invalid personality settings');
    const next = { ...this.state };
    if (p.enabled !== undefined) { if (typeof p.enabled !== 'boolean') throw new Error('Invalid personality settings: enabled'); next.enabled = p.enabled; }
    if (p.pinned !== undefined) { if (p.pinned !== null && !isPersonalityId(p.pinned)) throw new Error('Invalid personality settings: pinned must be one of ' + PERSONALITY_IDS.join(', ')); next.pinned = p.pinned; }
    if (this.options.file) {
      mkdirSync(dirname(this.options.file), { recursive: true });
      const temp = `${this.options.file}.tmp`;
      writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600 });
      renameSync(temp, this.options.file);
    }
    this.state = next;
    debug('%j', { event: 'prime_personality_settings', ...this.state });
    return this.settings();
  }
  /** The Workspace catalog through the supplied loader, cached 60 s; the built-in list (nothing marked registered) when there is no loader or it fails. */
  async catalog(loader?: CatalogLoader, signal?: AbortSignal): Promise<{ entries: CatalogEntry[]; source: 'workspace' | 'builtin'; reason?: string }> {
    throwIfAborted(signal);
    const now = this.now();
    if (this.cache && now - this.cache.at < CACHE_MS) return { entries: this.cache.entries, source: this.cache.source };
    if (!loader) return { entries: builtinCatalog(), source: 'builtin', reason: 'no Workspace catalog loader' };
    try {
      const entries = parseCatalog(await abortable(() => loader(signal), signal));
      throwIfAborted(signal);
      if (!entries.length) throw new Error('the Workspace listed no personalities');
      this.cache = { at: now, entries, source: 'workspace' };
      return { entries, source: 'workspace' };
    } catch (error) {
      throwIfAborted(signal);
      const reason = error instanceof Error ? error.message.slice(0, 200) : 'Workspace catalog unavailable';
      debug('%j', { event: 'prime_personality_catalog_failed', reason });
      return { entries: builtinCatalog(), source: 'builtin', reason };
    }
  }
  /** Picks the personality for one turn: null when auto-selection is off; the pinned profile when one is locked; otherwise the scorer's best. */
  async select(input: { prompt: string; history?: readonly Turn[]; loader?: CatalogLoader; signal?: AbortSignal }): Promise<Selection | null> {
    throwIfAborted(input.signal);
    if (!this.state.enabled) return null;
    const { entries } = await this.catalog(input.loader, input.signal);
    throwIfAborted(input.signal);
    const names = new Map(entries.map(e => [e.id, e.name]));
    const { ranked, intent, tone } = scorePersonalities(input.prompt, input.history ?? [], entries);
    const scores = Object.fromEntries(ranked.map(r => [r.id, r.score])) as Record<PersonalityId, number>;
    let selection: Selection;
    if (this.state.pinned) {
      selection = { id: this.state.pinned, name: names.get(this.state.pinned) ?? PROFILES[this.state.pinned].name, reason: 'pinned by the owner', fragment: PROFILES[this.state.pinned].fragment, pinned: true, intent, tone, scores };
    } else {
      const best = ranked[0];
      const why = [intent ? `${intent} intent` : 'no clear intent', tone ? `${tone} tone` : null, best.cues.length ? `cues: ${best.cues.map(c => `'${c}'`).join(', ')}` : (best.id === 'echo' ? 'default' : null)].filter(Boolean).join('; ');
      selection = { id: best.id, name: names.get(best.id) ?? PROFILES[best.id].name, reason: why, fragment: PROFILES[best.id].fragment, pinned: false, intent, tone, scores };
    }
    this.lastSelection = { ...selection, at: new Date(this.now()).toISOString() };
    debug('%j', { event: 'prime_personality_selected', id: selection.id, pinned: selection.pinned, intent, tone });
    return selection;
  }
  last(): { id: PersonalityId; name: string; reason: string; pinned: boolean; at: string } | null {
    const l = this.lastSelection;
    return l ? { id: l.id, name: l.name, reason: l.reason, pinned: l.pinned, at: l.at } : null;
  }
}
