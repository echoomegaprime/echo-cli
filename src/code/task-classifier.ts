/**
 * Task classifier for auto model routing (rules side). One turn is one of four classes:
 *   coding        - write/refactor/debug/review/explain code, stack traces, tests, build errors
 *   long_context  - whole documents, transcripts, PDFs, images or other large/multimodal input
 *   research      - current events, "latest"/"today", prices, anything that needs the live web
 *   general       - conversation, SITREPs about Echo's own fleet, Echo-internal operations, anything personal
 * The router maps a class to a provider chain (src/code/model-factory.ts). When the rules are not
 * confident, the router may ask Qwen one short question; this module stays deterministic.
 */
export type TaskClass = 'coding' | 'long_context' | 'research' | 'general';
export const TASK_CLASSES: readonly TaskClass[] = ['coding', 'long_context', 'research', 'general'];
export interface TaskClassification { task: TaskClass; confidence: number; reasons: string[]; scores: Record<TaskClass, number> }

/** A rule with several patterns counts once, however many of them match. */
interface Rule { name: string; weight: number; re: RegExp | RegExp[] }
const CODE_FENCE = /```[\s\S]*?```/g;
/** "Who's" and "Where's" are read as "Who is" and "Where is", so every rule scores them alike. */
const WHO_WHERE_IS = /\b(who|where)['’]s\b/gi;
/**
 * "Figure out" and "figure it out" are the verb, not a figure in a document. It is read as a word
 * of the same length, so distances in the rules stay. "The figure out of date here" is the noun.
 */
const FIGURE_OUT = /\bfigure(?=\s+(?:(?:it|this|that)\s+)?out\b(?!\s+of\b))/gi;
const CODE_EXT = 'ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|swift|cs|cpp|cc|c|h|hpp|rb|php|sh|ps1'
  + '|sql|css|scss|html|vue|svelte|toml|yaml|yml';
const CODE_FILE = String.raw`[\w.-]+\.(?:${CODE_EXT})\b`;
const OWN_OPERATION = 'deploy(?:ment)?|build|gate|tunnel|services?|nodes?|jobs?|runs?|backups?'
  + '|sync|migration|restart|cutover|release|rollout|canary';
/** A league draft is an event and a book store or club is a place or a group, not a text. */
const DRAFT_TEXT = String.raw`(?<!\b(?:nfl|nba|wnba|nhl|mlb|mls|afl|military)\s+)drafts?`
  + String.raw`(?![\s-]+(?:lottery|beers?|picks?(?!\s+up\b))\b)`;
const BOOK_TEXT = String.raw`books?(?![\s-]+(?:stores?|shops?|clubs?|signings?)\b)`;
const TEXT_NOUN = 'documents?|docs?|pdfs?|papers?|reports?|transcripts?|contracts?|spreadsheets?'
  + '|chapters?|articles?|essays?|manuscripts?|theses|thesis|whitepapers?|rfcs?'
  + '|spec(?:ification)?s?|log files?|datasets?|invoices?|receipts?|statements?|attachments?'
  + `|slide ?decks?|${DRAFT_TEXT}|${BOOK_TEXT}`;
/**
 * "What do the docs say" and "what is the weather report for Midland" ask the web, not a given text.
 * Only the document rule skips these words. "What is the weather report about" is about a text.
 */
const WEB_TEXT = new RegExp(
  /\bwhat (?:does|do) the docs say\b|\bwhat(?: is|['’]s) the weather report/.source
    + /(?=\s+(?:for|in|today|tonight|tomorrow)\b|\s*(?:[.!?]|$))/.source, 'gi');
/** The user gave a text along with the question, so "the docs" can be that text. */
const GIVEN_TEXT = /\b(?:attached|enclosed|pasted|uploaded)\b/i;
/** "How are our backups looking this morning": the time word is about our own systems, not the web. */
const FLEET_TODAY = new RegExp(
  /\bhow(?: (?:is|are)|['’]s) (?:the |our |my )?/.source
    + /(?:fleet|cluster|nodes?|gate|tunnel|services?|backups?)\b/.source
    // "The services sector" is a market question.
    + /(?! (?:sector|industry|markets?|stocks?)\b)/.source
    + /(?:[^.?!\n]|\.(?=\w)){0,200}\b(?:today|right now|tonight|this morning)\b/.source, 'i');
/** Cargo subcommands that are everyday words too: "the cargo check at customs". */
const CARGO_COMMAND = 'add|check|clean|doc|fix|new|remove|run|search|tree|update';
/** "A variable to" is a thing in code; "a variable rate" and one in an experiment are not. */
const VARIABLE_NOUN = String.raw`variable(?=\s*(?:[.!?,;:)]|$)|\s+(?:as|at|by|called|for|from|in`
  + String.raw`|inside|into|named|on|outside|to|using|value|with|without)\b)`
  + String.raw`(?!.{0,60}\b(?:equation|experiment|fixed|mortgage|study|survey)\b)`;
const VARIABLE_VERB = 'add|assign|change|convert|create|declare|define|delete|export|initiali[sz]e'
  + '|log|mock|pass|print|read|reassign|refactor|remove|rename|set|unset|update|use';
/** Near these words lint is fluff, not a code check. */
const LAUNDRY = String.raw`\b(?:clothes|couch|dryer|jacket|laundry|pants|shirt|sweater|towels?`
  + String.raw`|vent|washer)\b`;
/** Media that can be given along with a question. */
const MEDIA_NOUN = 'image|photo|picture|screenshot|diagram|chart|figure|scan|pdf|slide ?deck'
  + '|slides|presentation|video|audio recording|transcript';
const TIME_NOUN = 'morning|afternoon|evening|night|day|week|weekend|month|quarter|semester|season'
  + '|year|decade|summer|autumn|winter|holiday|christmas|easter|halloween|thanksgiving'
  + '|(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|april|june|july|august'
  + '|september|october|november|december'
  // May is also a verb ("this may be wrong"): the sentence must go on as after a date.
  + String.raw`|may(?=\s*(?:[.!?,;:)]|$)|\s+(?:about|after|around|because|before|but|by|during`
  + String.raw`|from|if|is|near|since|so|until|when|where|while|will|with|without)\b`
  + String.raw`|\s+(?:and|or)\s+(?!(?:may|might)\b)`
  + String.raw`|\s+(?:at|for|in|on|to)\s+(?!(?:average|example|fact|first|least|part|some|times)\b))`;
/** "This long weekend", "this school year", "this Mother's Day", "this three-day weekend". */
const TIME_WORD = 'coming|next|past|upcoming|long|short|whole|entire|busy|new|hot|cold|rainy|snowy'
  + String.raw`|holiday|school|fiscal|financial|academic|memorial|labou?r|[a-z]+['’]s|\w+-day`;
const PLACE_NOUN = 'airport|area|arena|beach|bridge|building|cafe|campus|castle|cathedral|cemetery'
  + '|church|city|club|country|county|farm|forest|gallery|garden|gym|hospital|hotel|house|island'
  + '|lake|library|mall|mosque|museum|neighbou?rhood|office|park|place|region|restaurant|room'
  + '|school|shop|stadium|state|station|store|street|studio|temple|theat(?:er|re)|town|trail'
  + '|venue|village|zoo';
/** After these words "this fall" is a verb or a drop and "this spring" a thing, not a season. */
const NOT_SEASON = String.raw`\b(?:can|could|does|might|should|will|would)(?:n?['’]t)?`
  + String.raw`|\b(?:cause[ds]?|explain|what['’]s)|\b(?:in|from)\s+the\s+(?:${MEDIA_NOUN})\s*,`
  // "Is this fall normal" asks about the drop; "my presentation is this fall" gives a date.
  + String.raw`|(?:^|[.!?,;:]|\b(?:and|but|or|so|what|when|where|why|how(?:\s+\w+)?))\s*`
  + String.raw`(?:is|was|did)(?:n['’]t)?`;
/** "What is this place" and "the photo of this house" can be about what a given photo shows. */
const SHOWN_PLACE = String.raw`\b(?:what(?:['’]s|\s+is|\s+was)|where\s+(?:is|was)|identify|name`
  + String.raw`|recogni[sz]e|(?:the|i\s+(?:have|took)\s+an?)\s+(?:${MEDIA_NOUN})\s+of)`;
/** "This weekend" and "in this town" do not point at given media. */
const UNDATED_THIS = String.raw`this(?!\s+(?:(?:${TIME_WORD})\s+){0,2}(?:${TIME_NOUN})\b)`
  + String.raw`(?!(?<!(?:${NOT_SEASON})\s+this)\s+(?:(?:${TIME_WORD})\s+){0,2}`
  + String.raw`(?:fall|march|spring)\b)`;
const GIVEN_THIS = UNDATED_THIS + String.raw`(?!(?<!${SHOWN_PLACE}\s+this)\s+`
  + String.raw`(?:(?:beautiful|big|little|local|new|old|small)\s+)?(?:${PLACE_NOUN})\b)`;
/** A "birthday bash" and "the bash on Friday" are parties, not the shell. */
const SHELL_BASH = String.raw`(?<!\b(?:anniversary|annual|big|birthday|christmas|engagement`
  + String.raw`|farewell|graduation|halloween|holiday|housewarming|retirement|reunion|summer`
  + String.raw`|wedding)[\s-]+)\bbash\b(?!(?<=\b(?:a|our|the)\s+bash)`
  + String.raw`\s*(?:[.!?,](?!\w)|$|(?:at|for|next|on|this|tonight)\b))`;
/** A "ball python" and "a python eats" are about the snake; "a Python snake game" is code. */
const PYTHON_LANGUAGE = String.raw`(?<!\b(?:baby|ball|burmese|carpet|monty|pet|reticulated|rock`
  + String.raw`|royal)[\s-]+)\bpython\b(?!\s+(?:skin|snakes?(?!\s+(?:case|games?)\b))\b)`
  + String.raw`(?!(?<=\b(?:a|the)\s+python)\s+(?:bites?|eats?|hunts?|lives?|sheds?|swallows?)\b)`;
/** "The island of Java", "a trip to Java" and "a cup of java" are not the language. */
const JAVA_LANGUAGE = String.raw`(?<!\b(?:central|east|west|cups?\s+of|islands?\s+of`
  + String.raw`|(?:flights?|fly|travel|trips?)\s+to|volcano(?:es)?\s+(?:in|of|on))\s+)`
  + String.raw`\bjava\b(?![\s-]+(?:islands?|sea)\b|,\s*indonesia\b)`;
const SUBSTANCE = 'alcohol|caffeine|cannabis|cocaine|drug|heroin|medication|nicotine|opiate'
  + '|opioid|painkiller|pill|tobacco';
/** A dependency on a substance or a person is a private health matter, not a package. */
const CODE_DEPENDENCY = String.raw`(?<!\b(?:(?:${SUBSTANCE})s?|chemical|co|crown|emotional`
  + String.raw`|gambling|physical|psychological|substance)[\s-]+)\bdependency\b`
  + String.raw`(?!\s+on\s+(?:(?:my|prescription|sleeping|strong)\s+){0,2}(?:${SUBSTANCE})s?\b)`;
/** "The math test module" and "the math module test" are code, not a test that a person takes. */
const TEST_CODE = 'api|app|build|cases?|database|files?|functions?|import|modules?|parser|runner'
  + '|scripts?|server|suites?';
const FAILURE = String.raw`\b(?:error|failing|fails|failed|broken|crash(?:es|ed|ing)?)\b`;
/** A school subject can also name code: "the physics engine test", "the browser history test". */
const SCHOOL_TEST = '(?:algebra|biology|calculus|chemistry|english|french|geography|geometry'
  + String.raw`|(?<!\b(?:browser|browsing|chat|commit|git|order|search|undo|version)\s+)history`
  + String.raw`|math(?:s|ematics)?|physics|science|spanish|spelling|(?<!\bcomputer\s+)vision)\b`
  + String.raw`(?![\s-]+(?:component|engine|framework|helpers?|library|models?|packages?|page`
  + String.raw`|plugin|service|solver|utils?)\b)`;
const TEST_KIND = String.raw`\b(?:alcohol|blood|driver['’]?s|driving|drugs?|emissions?`
  + '|eye(?:sight)?|hearing|pregnancy|road|school|smog|urine'
  + String.raw`|${SCHOOL_TEST})\b`;
/** "Explain in English what the test does" names no English test. */
const TEST_WORD = String.raw`(?:(?!(?:does|how|is|unit|what|when|where|which|who|why)\b`
  + String.raw`|(?:${TEST_CODE})\b|${FAILURE})[\w'’]+[\s-]+)`;
/**
 * A driving, blood or school test is a private matter, also as "the driving part of my test" and
 * "I failed the test for my driver's license". "The driving test booking page" is code.
 */
const EVERYDAY_TEST = String.raw`(?:${TEST_KIND}[\s-]+${TEST_WORD}{0,4}tests?\b`
  + String.raw`(?![\s-]+(?:${TEST_CODE}|(?:(?:booking|results?)\s+)?`
  + String.raw`(?:endpoint|form|page|website)s?)\b)`
  + String.raw`|\bfail(?:s|ed|ing)?\s+(?:a|her|his|its|my|our|the|their|this)\s+`
  + String.raw`${TEST_WORD}{0,2}tests?\s+(?:about|at|for|in|of|on|to\s+get)\s+`
  + String.raw`${TEST_WORD}{0,2}${TEST_KIND}(?![\s-]+(?:${TEST_CODE})\b))`;
const HAS_FAILED = String.raw`(?:(?:been|has|is|just|keeps|still|was)\s+){0,2}`
  + String.raw`(?:broken|crash(?:es|ed|ing)?|fail(?:s|ed|ing)?)\b`;
/** The engine control module is a part of a car that fails its emissions test. */
const CODE_MODULE = String.raw`(?<!\b(?:abs|airbag|control|engine|ignition)\s+)modules?\b`;
/** "How do I build confidence" is not a build. */
const CODE_BUILD = String.raw`(?:broken|during|in|last|latest|my|our|the|this)\s+build\b`;
/** These are about software even when the prompt names an everyday test. */
const SOFTWARE_WORK = [
  // "The module failed" is code; "everyone in the module failed" is a school.
  String.raw`\b(?:app|build|ci|commit|deploy|pipeline|pr|script`
    + String.raw`|(?<!\b(?:in|of)\s+\w+\s+)${CODE_MODULE})\s+${HAS_FAILED}`,
  // "My code fails the math test" is software; "everyone in the program failed" is not.
  String.raw`(?<!\b(?:at|from|in|of)\s+)\b(?:my|our|the|this)\s+(?:new\s+)?`
    + String.raw`(?:code|function|library|parser|program)\s+${HAS_FAILED}`
    + String.raw`(?!\s+(?:her|him|me|them|us)\b)`,
  // The test itself fails on code. "I have a script" can be a prescription.
  String.raw`\btests?\s+${HAS_FAILED}(?:\s+to\s+build\b|[^.!?,\n]{0,40}\b(?:ci\b|compile\b`
    + String.raw`|import\b|pipeline\b|(?:in|the|this)\s+script\b|${CODE_BUILD}|${CODE_MODULE}))`,
  String.raw`${FAILURE}(?:.{0,40}\bci\b|\s+to\s+compile\b`
    + String.raw`|\s+(?:after|at|during|in|on)\s+(?:(?:my|our|the|this)\s+)?`
    + String.raw`(?:build|compile|deploy|import|pipeline|script)\b)`,
  // "Can I run the test again" is a person; "an error when I run the test" is software.
  // "My car failed when running the emissions test" is a car.
  String.raw`(?<!\b(?:car|he|i|she|they|truck|van|vehicle|we)\s+(?:(?:had|has|have|just)\s+)?)`
    + String.raw`${FAILURE}(?:(?!${EVERYDAY_TEST}).){0,40}\bwhen\s+`
    + String.raw`(?:(?:i|we)\s+(?:compile|import)|(?:(?:i|we)\s+(?:ran|run)|running)\s+`
    + String.raw`(?:(?!(?:driving|emissions?|road|smog)\b)[\w-]+\s+){0,2}tests?)\b`,
  String.raw`\berror\s+(?:from|in)\s+(?:[\w-]+\s+){0,2}${CODE_MODULE}`,
  String.raw`\b(?:build|compile|deploy|import|script|${CODE_MODULE})\s+errors?\b`,
  String.raw`\b(?:debug|refactor)\b`,
  String.raw`\b(?:fix|implement|patch)\s+(?:(?:a|my|that|the|this)\s+function\b`
    + String.raw`|(?:[\w-]+\s+){0,3}(?:(?:bugs?|endpoints?|handlers?|lint)\b`
    + String.raw`|${CODE_BUILD}|${CODE_MODULE}))`,
  // "Fix the failing blood pressure test" is code; a car can have a failing emissions test.
  String.raw`\bfix\s+(?:(?:our|the|this)\s+)?(?:broken|failing|flaky)\s+`
    + String.raw`(?:(?!(?:after|at|before|during|emissions?|for|from|her|his|in|its|my|of|on`
    + String.raw`|since|smog|the|to|with)\b)[\w-]+\s+){1,4}tests?\b`,
  // "Fix the math test" is an order to the assistant; "how do I fix my test result" is not.
  String.raw`(?:(?:^|[.!?;:,\n])[ \t]*|\b(?:and|please|then|you)\s+)fix\s+`
    + String.raw`(?:(?:a|our|that|the|these|this)\s+)?`
    + String.raw`(?:(?:bugs?|errors?|failures?)\s+in\s+(?:(?:our|the|this)\s+)?)?`
    + String.raw`(?:(?:broken|failing|flaky)\s+)?`
    + String.raw`(?:(?!(?:after|before|for|her|his|my|to)\b)[\w-]+\s+){0,2}tests?\b`,
].join('|');
/**
 * The prompt names an everyday test and a failure, and nothing in it is about software.
 * The word "error" alone is not a failed test: "fix the error on the driving test page".
 */
const PRIVATE_TEST = new RegExp(String.raw`^(?=[\s\S]*?${EVERYDAY_TEST})`
  + String.raw`(?=[\s\S]*?\b(?:broken|crash(?:es|ed|ing)?|fail(?:s|ed|ing|ures?)?`
  + String.raw`|flunk(?:s|ed|ing)?)\b)`
  + String.raw`(?![\s\S]*?(?:${SOFTWARE_WORK}))`, 'i');
/** In a private test prompt these loose rules match everyday words only. */
const NOT_FOR_PRIVATE_TEST = ['error message', 'fix target'];
/** "How do I fix my test anxiety" and "implement a study plan" are not code verbs there. */
const PRIVATE_TEST_VERB = /\b(?:failing|fix|implement)\b/gi;
const RULES: Record<TaskClass, Rule[]> = {
  coding: [
    { name: 'code fence', weight: 3, re: /```/ },
    { name: 'stack trace', weight: 3, re: /\b(?:Traceback \(most recent call last\)|at [\w$.<>]+ \([^)]*:\d+:\d+\)|Exception in thread|error TS\d{4}|\bE\d{4}\b|panic:|segmentation fault|NullPointerException|TypeError:|ReferenceError:|SyntaxError:|ModuleNotFoundError|npm ERR!|\bexit code \d+)/i },
    { name: 'code verb', weight: 2, re: [
      /\b(?:refactor|debug|implement|code review|compiler|type-?check|stack ?trace)\b/i,
      /\bfix (?:the|this|my|a) (?:bug|test|build|error|function|code)\b/i,
      /\bwrite (?:a|the|some|me) (?:function|class|script|test|unit test|module|component)\b/i,
      /\bwrite (?:a|the|some|me) (?:regex|query|migration)\b/i,
      /\badd (?:a |the )?(?:test|unit test|type|types|typing)s?\b|\bunit tests?\b/i,
      /\breview (?:this|my|the) (?:pr|pull request|diff|patch|code)\b/i,
      /\b(?:null pointer|segfault|merge conflict|rebase|pull request|why does this throw)\b/i,
      /\bgit (?:bisect|blame|cherry-pick|diff)\b|\b(?:regression|failing) test\b/i,
      /\bbuild (?:fails|failure|is failing|broke)\b|\bbroken build\b/i,
      // lint is also fluff on clothes: the bare word needs programming context.
      /\blint(?:ing|er)\b|\blint-staged\b|\bgolangci-lint\b|[`$][ \t]*(?:make\s+)?lint\b/i,
      new RegExp(String.raw`(?<!${LAUNDRY}.{0,60})\blint\s+(?:checks?|commands?|config(?:uration)?`
        + '|errors?|failures?|issues?|jobs?|problems?|rules?|scripts?|steps?|violations?'
        + String.raw`|warnings?)\b(?!.{0,60}${LAUNDRY})`, 'i'),
      /\bfix (?:the|this|my|a) lint\b(?=\s*(?:[.!?,;:]|$))|\blint\s+fail(?:s|ed|ing)?\b/i,
      /\brun(?:ning)?\s+(?:the\s+)?lint\b(?!\s+(?:brush|remover|roller|screen|trap)\b)/i,
      /\b(?:fail|pass)(?:s|es|ed|ing)?\s+(?:the\s+)?lint\b(?=\s*(?:[.!?,;:]|$))/i,
      /\blint\s+(?:and|or)\s+(?:build|format|tests?|type-?check)\b/i,
      /\b(?:build|format|tests?),?\s+and\s+lint\b|\blint\s+in\s+(?:programming|coding)\b/i,
      new RegExp(/\blint\s+(?:(?:a|all|my|our|the|these|this)\s+){0,2}/.source
        + /(?:(?!(?:from|in|off|on|over)\s)[\w.+#-]+\s+)?/.source
        + /(?:code|codebase|files?|project|repo(?:sitory)?|scripts?)\b/.source, 'i'),
      /\b(?:compile|compilation)\b.{0,40}\b(?:code|program|source|file|project|package|binary|c\+\+|rust|java|python|typescript|javascript)\b|\b(?:code|program|source|file|project|package|binary|c\+\+|rust|java|python|typescript|javascript)\b.{0,40}\bcompile\b/i,
      /\b(?:catch|throw|handle|raise)\s+(?:an?\s+)?exception\b|\bexception\b.{0,30}\b(?:in|from|using)\s+(?:python|java|javascript|typescript|c\+\+|rust)\b/i,
    ] },
    { name: 'code noun', weight: 1.5, re: [
      /\b(?:interface|typescript|javascript)\b/i,
      // python, java, bash and dependency are everyday words too: see the constants above.
      new RegExp(PYTHON_LANGUAGE, 'i'),
      new RegExp(JAVA_LANGUAGE, 'i'),
      new RegExp(SHELL_BASH, 'i'),
      new RegExp(CODE_DEPENDENCY, 'i'),
      /\b(?:bash|python)\s+(?:code|commands?|functions?|(?:for\s+)?loops?|projects?|scripts?)\b/i,
      /\bRust\b/,
      new RegExp(String.raw`\b(?:rust|borrow checker|ownership|lifetimes?|crate|trait)s?\b.{0,30}`
        + String.raw`\b(?:code|program|function|loop|language|ownership|borrow|compile|write`
        + String.raw`|explain)\b`, 'i'),
      /\b(?:golang|kotlin|powershell|sql|regex|json|yaml|dockerfile)\b/i,
      /\b(?:docker-compose|kubernetes|vue|svelte|node\.?js|npm|pnpm|pip)\b/i,
      // cargo is also freight ("cargo ship", "cargo pants"): it needs a command or a package.
      /\bcargo\s+(?:bench|build|clippy|compile|fmt|init|install|nextest)\b(?![\s-]+up\b)/i,
      /\bcargo\s+(?:publish|rustc|uninstall|test(?!\s+(?:flights?|loads?|weights?)\b))\b/i,
      /\bcargo(?:\.(?:lock|toml)|\s+(?:commands?|errors?|workspaces?|package manager))\b/i,
      /[`$][ \t]*cargo\s+[a-z]/,
      new RegExp(String.raw`\b(?:execute|run(?:ning)?|use|using)\s+cargo\s+`
        + String.raw`(?:${CARGO_COMMAND})\b`, 'i'),
      new RegExp(String.raw`(?<!\b(?:a|our|the|this)\s+)\bcargo\s+(?:${CARGO_COMMAND})\s+`
        + String.raw`(?:(?:command|do|errors?|fail(?:s|ed|ing)?|hangs?)\b|--?[a-z])`, 'i'),
      new RegExp(String.raw`(?:^\s*|\bwhat is\s+)cargo\s+(?:${CARGO_COMMAND})`
        + String.raw`(?=\s*(?:[.!?]|$))`, 'i'),
      /\binstall(?:ing)?\s+(?:[\w-]+\s+){1,3}(?:using|via|with)\s+cargo\b(?=\s*(?:[.!?,;:]|$))/i,
      new RegExp(/\b(?:add|build|compile|create|manage|publish|remove|update)\s+/.source
        + /(?:\w+\s+){0,2}(?:crates?|packages?|projects?)\s+(?:using|via|with)\s+cargo\b/.source
        + /(?=\s*(?:[.!?,;:]|$))/.source, 'i'),
      /\binstall(?:ing)?\s+cargo\b(?=\s*(?:[.!?,;:]|$)|\s+(?:from|on|using|via|with)\b)/i,
      /\bhow (?:do|can) i use cargo\b(?=\s*(?:[.!?]|$)|\s+(?:to|with)\b)/i,
      /\b(?:use|using)\s+cargo\s+to\s+(?:build|compile|install|publish|test)\b/i,
      // variable is also an everyday adjective ("variable winds"): it must be a thing in code.
      new RegExp(String.raw`\b(?:${VARIABLE_VERB})\s+(?:an?|my|that|the|this)\s+(?:new\s+)?`
        + VARIABLE_NOUN, 'i'),
      new RegExp(String.raw`\b(?:boolean|global|integer|local|loop|shell|static|string)\s+`
        + VARIABLE_NOUN, 'i'),
      /\benv(?:ironment)?\s+variable\b|\bPATH variable\b|\bvariable\s+(?:called|named)\s/i,
      new RegExp(/\bvariable\s+(?:(?:is|isn['’]t|was)\s+)?/.source
        + /(?:(?:already|always|never|not)\s+)?/.source
        + '(?:declared|defined|initiali[sz]ed|null|out of scope|reassigned|undefined|unused)'
        + String.raw`\b`, 'i'),
      /\b(?:this|my)\s+variable\s+(?:changes?|changing|contains?|do|empty|equals?|has|have)\b/i,
      /\b(?:this|my)\s+variable\s+(?:holds?|mean|stores?|used)\b/i,
      /\bvariable\s+(?:names?|declarations?|assignment|hoisting|interpolation|shadowing)\b/i,
      /\b(?:explain|how does|what is)\s+variable\s+scope\b/i,
      /\bvariable(?:\s+is)?\s+in\s+(?:programming|coding|code|ruby|php|dart|lua|perl|scala|c)\b/i,
      /\bvariable\s+(?:in|inside|outside)\s+(?:a|my|the|this)\s+(?:function|loop|script)\b/i,
      /\b(?:save|store)\b.{0,40}\bin\s+a\s+variable\b(?=\s*(?:[.!?,;:]|$))/i,
      /\bwhat is a variable\b(?=\s*(?:[.!?]|$))/i,
      /\ba\s+variable\s+(?:and|or|vs\.?|versus)\s+a\s+constant\b(?=\s*(?:[.!?]|$)|\s+in\b)/i,
      /\b[a-z]+[A-Z_]\w*\s+variable\b|\bvariable\s+[a-z]+[A-Z_]\w*/,
      /\b(?:vitest|jest|pytest|mypy|ruff|eslint|tsc|webpack|vite|api endpoint|unit test)\b/i,
      /\b(?:integration test|package\.json|tsconfig|pyproject|requirements\.txt)\b/i,
      /\b(?:makefile|cmake|middleware|diff|snippet)\b/i,
      /(?<!\w)c\+\+(?!\w)|(?<!\w)c#(?!\w)/i,
      // function, yarn and patch are everyday words too ("the function of the liver").
      // "this function" is code with any verb, unless it is an event or a room.
      /(?<!(?:attend|invited to|wear to)\s)\b(?:this|my)\s+function\b(?!\s+(?:of|hall|room)\b)/i,
      /\b(?:a|the|that)\s+function\s+(?:do|work|runs?|returns?|throws?|slow|undefined)\b/i,
      /\b(?:a|the|that)\s+function\s+(?:is\s+)?(?:called(?!\s+off\b)|defined|fails?|used)\b/i,
      /\b(?:call|declare|define|import|invoke|pass)\s+(?:a|the)\s+function\b(?!\s+(?:of|room)\b)/i,
      /\b(?:exit|mock|optimi[sz]e|rename|test|use)\s+(?:a|the)\s+function\b(?!\s+(?:of|room)\b)/i,
      /\b(?:convert|debug|refactor|review|rewrite)\s+(?:a|the)\s+function\b(?!\s+(?:of|room)\b)/i,
      /\b(?:convert|rename|rewrite|simplify)\s+(?:my|the)\s+(?:[\w$]+\s+)?function\b(?!\s+of\b)/i,
      /\bexplain\s+(?:a|the)\s+function\b(?!\s+(?:and|of|that)\b)/i,
      /\b(?:bugs? in|inside|wrong with)\s+(?:a|the)\s+function\b(?!\s+(?:of|room)\b)/i,
      /\b(?:add|build|give me|make|need|show me)\s+a\s+function\b(?!\s+(?:of|hall|room)\b)/i,
      /\b(?:create|implement|write)(?: me)? an? (?:[\w-]+ ){0,2}function\b(?!\s+(?:of|room)\b)/i,
      /\b(?:add|make)\s+a\s+(?:new|simple|small)\s+function\b(?!\s+(?:of|room)\b)/i,
      /\b[a-z]+[A-Z_]\w*(?:\(\))?\s+function\b|\bfunction\s+[a-z]+[A-Z_]\w*/,
      /\b(?:arrow|anonymous|async|callback|hash|helper|lambda|pure|recursive)\s+functions?\b/i,
      /\bfunction\s+(?:arguments?|declarations?|definitions?|parameters?|signatures?)\b/i,
      /\bfunction\s+(?:names?|overloading|pointers?|calls?(?!\s+for\b))\b/i,
      /\bfunctions?\s+in\s+(?:ruby|php|dart|lua|perl|scala|c)\b/i,
      /\bfunctions?\s+(?:and|or|vs\.?|versus)\s+(?:an?\s+)?methods?\b/i,
      /\bbetween\s+a\s+function\s+and\b/i,
      /\bwhat is a function\b(?=\s*(?:[.!?]|$))|\bis not a function\b(?!\s+of\b)/i,
      /\bfunction\s+[\w$]+\((?!s\))|\bfunction\s*\([^)\n]{0,200}\)\s*\{/,
      /\byarn(?:\.lock|\s+(?:install|workspaces?|dlx|lockfile|package manager))\b/i,
      /(?:^|[`$;&\n]|\brun(?:ning)?)[ \t]*yarn\s+(?:add|build|dev|remove|run|start|test)\b/i,
      /\b(?:add|install|remove|update|upgrade|publish)\s+(?:\w+\s+){0,2}packages?\s+(?:with|using|via)\s+yarn\b/i,
      /\b(?:add|install|remove|update|upgrade)\s+(?:\w+\s+)?dependencies\s+(?:with|using|via)\s+yarn\b/i,
      /\binstall(?:ing)?\s+yarn\b/i,
      /\brun(?:ning)?\s+yarn\b(?!\s+(?:along|around|over|through|under)\b)/i,
      /\byarn\s+(?:build|dev|init|publish)\b(?!\s+up\b)/i,
      /\byarn\s+(?:add|lint|remove|run|start|test)\s+(?:command|do|not|works?)\b/i,
      /\byarn\s+(?:(?:add|lint|remove|run|start|test)\s+)?(?:errors?|fail(?:s|ed|ing)?|scripts?)\b/i,
      /\b(?:git|kernel|monkey|security|software)[ -]patch\b/i,
      /\bpatch\s+(?:files?|releases?|versions?|requests?|endpoints?)\b/i,
      /\bpatch\s+(?:a|the|this|my)\s+(?:code|kernel|library|package|server|vulnerability)\b/i,
      // "this patch" is code with any verb, unless it is ground, cloth or skin.
      /(?<!(?:iron|sew|wear)\s)\bthis\s+patch\b(?!\s+of\b|.{0,40}\b(?:jacket|jeans|skin)\b)/i,
      /\b(?:create|generate)\s+a\s+patch\b(?!\s+of\b|.{0,40}\b(?:jacket|jeans|quilt|skin)\b)/i,
      /\b(?:explain|merge|rebase|revert|review|submit|write)\s+(?:a|the|my)\s+patch\b(?!\s+of\b)/i,
      /\b(?:a|the|my)\s+patch\s+(?:appl(?:y|ies)\s+cleanly|conflicts?|fail(?:s|ed)?)\b/i,
      /\bapply\s+(?:a|the|my)\s+patch\s+(?:in|using|with)\s+git\b/i,
      /\bapply\s+(?:a|the|my)\s+patch\s+to\s+(?:the |my )?(?:repo|branch|code)/i,
      // class, method, react and swift are everyday words too: they need programming context.
      /\b(?:abstract|base|static|css)\s+class\b/i,
      /\b(?:class|method)\s+in\s+(?:ruby|php|dart|oop)\b(?=\s*(?:[.!?,;:]|$))/i,
      /\bclass\s+(?:constructor|declaration|inheritance)\b|\b(?:declare|instantiate)\s+a\s+class\b/i,
      /\bclass\s+(?:and|or|vs\.?)\s+(?:an?\s+)?(?:object|struct|instance)\b/i,
      /\bclass\s+[A-Z]\w*\s*(?:\{|(?:extends|implements)\s)/,
      /\bclass\s+[A-Z]\w*(?:\([\w., =]*\)\s*:|\s*:\s*(?:pass\b|"""|\w+\s*=))/,
      /\b(?:what is|define|extend|subclass)\s+a\s+class\b(?=\s*(?:[.!?]|$))/i,
      /\bwhat\s+does\s+this\s+class\s+do\b(?=\s*(?:[.!?]|$))/i,
      /\bcreate a class for an? (?:(?:bank|user) account|shopping cart|linked list)\b/i,
      /\b(?:abstract|static|instance|http)\s+method\b|\ba\s+class\s+method\b/i,
      /\bmethod\s+(?:signature|overrid(?:e|ing)|overloading)\b/i,
      // "The method calls for rice" is a recipe: calls and returns need a code-like ending.
      /\bmethod\s+calls?\b(?=\s*(?:[.!?,;:]|$))/i,
      /\bwhat\s+does\s+(?:a|the|this|my)\s+method\s+return\b(?=\s*(?:[.!?]|$))/i,
      /\bmethod\s+returns?\s+(?:null|nil|undefined|true|false|void)\b/i,
      /\bmethod\s+returns?\s+an?\s+(?:string|boolean|integer|array|promise)\b/i,
      /\b(?:declare|override|overload|invoke)\s+(?:a|the|this)\s+method\b/i,
      /\bwrite\s+a\s+method\s+that\s+(?:sorts|returns|reverses|parses|computes|prints)\b/i,
      /\bcall\s+(?:a|the|this)\s+method\s+(?:on|from)\s+(?:an?|the)\s+(?:object|instance)\b/i,
      /\badd\s+(?:a|the|this)\s+method\s+to\s+(?:an?|the|this)\s+(?:class|struct|object)\b/i,
      /\breact(?:\.?js|\s+(?:native|hooks?|components?|router|props|query|apps?|project|code))\b/i,
      /\breact\s+(?:vs\.?|versus|or|and)\s+(?:angular|preact|jquery)\b/i,
      /\bReact\s+(?:state|context|refs?|effects?|is|does|renders?|re-renders?)\b/,
      /\b(?:in|using|with)\s+react\b/i,
      // Swift is also a surname, a car and a bank code: a capital letter alone is not enough.
      /\bswift\s+(?:language|programming|package manager|optionals?|structs?|enums?)\b/i,
      /\bSwift\s+(?:closures?|protocols?|generics|concurrency|syntax|arrays?)\b(?!\s+of\b)/,
      /(?<!\b(?:believe|interested|see)\s+)\b(?:in|using)\s+swift(?=\s*(?:[.!?;:]|$))/i,
      /\b(?:[Ii]n|[Uu]sing)\s+Swift(?=,|\s+\d\b)/,
      /\b(?:apps?|code|coding)\s+(?:in|using|with)\s+swift\b(?=\s*(?:[.!?,;:]|$))/i,
      /\b(?:[Ww]hat is|[Ll]earn|[Ee]xplain)\s+Swift(?=\s*(?:[.!?]|$))/,
      /\b(?:[Ww]rite|[Rr]un)\s+Swift\s+code\b/,
      // React by name: a capital inside a sentence.
      /\bReact\b(?<!(?:^|[.!?\n"'“‘])[\s*-]*React)/,
      // Keep lowercase "go" local unless the surrounding text identifies programming.
      /\bgo\s+(?:language|programming|module)\b/i,
      /\b(?:what is|write|read|compile|review|debug|run)\s+go code\b(?=\s*(?:[.!?,;:]|$))/i,
      /\b(?:goroutines?|structs?|web server|(?:read|write) a file)\s+(?:in|using|with)\s+go\b(?!-)/i,
      /\b(?:sort|append to|iterate over|reverse|declare|initialize|create)\s+(?:a |an )?slices?\s+(?:in|using|with)\s+go\b(?!-)/i,
      // The Go language: capital G, and not the verb opening a sentence ("Go home").
      /\bGo\b(?<!(?:^|[.!?\n"'“‘])[\s*-]*Go)/,
    ] },
    { name: 'code path', weight: 2, re: [
      new RegExp(/(?:^|[\s"'(`])(?:[\w.-]+\/)*/.source + CODE_FILE),
      // A full path starts at /, ~ or a drive. A folder named next.js does not make notes.txt code.
      new RegExp(/(?:^|[\s"'(`])(?:\/|(?:~|[A-Za-z]:)[\\/])(?:[\w.-]+[\\/])*/.source
        + CODE_FILE + /(?![\w-]*[\\/.]\w)/.source),
    ] },
    { name: 'error message', weight: 1.5, re: new RegExp(String.raw`${FAILURE}.{0,40}`
      + String.raw`\b(?:test|build|compile|import|module|function|script|deploy|ci)\b`, 'i') },
    // Grok draft (wrap.sh, 2026-11-04): "fix/debug/refactor/implement ... function/class/bug/error/test", and inline code (an assignment or a call).
    { name: 'fix target', weight: 2.5, re: /\b(?:fix|debug|refactor|implement|patch)\b.{0,48}\b(?:function|class|bug|error|test|build|module|handler|endpoint)s?\b/i },
    // let, import, return and await are everyday words too: they need code syntax around them.
    { name: 'inline code', weight: 3, re: [
      /\b(?:const|var|def|fn|func|async)\s+[\w$]+\b/,
      /\blet\s+(?:mut\s+)?[\w$]+\s*(?::[^=;\n]{1,60})?=|\bfor\s*\(let\b/,
      /(?:^|[;{}\n])[ \t]*let\s+[\w$]+\s*(?::[^=;\n]{1,60})?;/,
      /(?:^|[;:`\n])[ \t]*import\s+[\w$.*]+(?:,\s*[\w.]+)*(?:\s+as\s+\w+)? *(?:$|[;#`\r\n])/,
      /\bimport\s+[\w$][^'"\n;]{0,200}\sfrom\s+['"]|\bfrom\s+[\w.]+\s+import\s+[\w(*]/,
      /\b(?:return|await)\s+(?:(?:new|await)\s+)?[\w$.]+\((?!s\))/,
      /\breturn\s+(?:null|nil|None|undefined|[Tt]rue|[Ff]alse)\b/,
      /\breturn\s+[\w$.[\]]+(?:\s*[-+*/%<>=!&|?:]{1,3}\s*[\w$.[\]]+)+\s*;/,
      /\b(?:return|await)\s+[\w$.[\]]+\s*;[ \t]*(?:$|[\r\n}])/,
      /[\w$]+\.[\w$]+\([^)]*\)|=>\s*[{(]|\bnull\b.{0,12}\.[\w$]+\(|;\s*[\w$]+\.[\w$]+\(/,
    ] },
  ],
  long_context: [
    { name: 'document', weight: 3, re: new RegExp(
      /\b(?:this|the|these|those|both|two|attached|following|whole|entire|full|long)/.source
        .replace('|long', String.raw`|long|\d+[- ]page`)
        + String.raw`\s+(?:[\w-]+\s+){0,2}(?:${TEXT_NOUN})\b`, 'i') },
    { name: 'summarise', weight: 2, re: [
      /\b(?:summari[sz]e|summary of|condense|tl;?dr|chapter by chapter|differing clauses)\b/i,
      // digest is an everyday verb too ("easy to digest"): it needs a text to shorten.
      /\b(?:a|brief|daily|quick|short|weekly)\s+digest\b|\bdigest\s+of\b/i,
      /\bdigest\s+(?:this|these|the|my)\s+(?:emails?|logs?|messages?|notes?|text|threads?)\b/i,
      /\bextract (?:the |all |every )?(?:key|main|action|table|figure|date|name|clause)s?\b/i,
      /\bextract (?:the |all |every )?(?:requirement|line item|signature)s?\b/i,
      /\bcompare (?:these|the two|both|those) (?:\w+ )?(?:documents?|versions?|drafts?)\b/i,
      /\bcompare (?:these|the two|both|those) (?:\w+ )?(?:contracts?|files?|reports?)\b/i,
      /\bcompare (?:these|the two|both|those) (?:\w+ )?(?:papers?|transcripts?)\b/i,
      /\btranslate (?:this|the) (?:document|pdf|transcript|chapter)\b/i,
    ] },
    { name: 'multimodal', weight: 3, re: [
      new RegExp(String.raw`\b(?:${MEDIA_NOUN})\b.{0,40}`
        + String.raw`\b(?:attached|below|here|enclosed|uploaded|${GIVEN_THIS})\b`, 'i'),
      // "In the photo, does this building look safe": the opening words give the photo.
      new RegExp(/(?:^|[.!?,]\s*)(?:in|from|based on|look(?:ing)? at|i (?:have|took))\s+/.source
        + /(?:an?|my|the)\s+(?:image|photo|picture|screenshot|diagram|chart|figure|video)/.source
        + String.raw`\s*[,.;:].{0,40}\b${UNDATED_THIS}\b`, 'i'),
      // "What does this chart say about sales this month": the first "this" gives the chart.
      new RegExp(String.raw`\bthis\s+(?:${MEDIA_NOUN})\b(?!\s+games?\b).{0,40}\bthis\b`, 'i'),
      new RegExp(/\b(?:attached|uploaded|enclosed|here is|here['’]s|see|pasted)\b.{0,30}/.source
        + String.raw`\b(?:image|photo|picture|screenshot|diagram|chart|pdf|scan|slides|video`
        + String.raw`|recording|transcript|document|file)\b`, 'i'),
      /\bwhat(?:['’]s| is) in (?:this|the) (?:image|photo|picture|screenshot)\b/i,
      /\bdescribe (?:this|the) (?:image|photo|picture|screenshot|diagram)\b/i,
      /\b(?:read|ocr|transcribe|scan) (?:this|the|these) (?:image|photo|screenshot|scan|page)s?\b/i,
      /\bthis (?:screenshot|image|photo|pdf|scan|diagram)\b|\bocr\b/i,
    ] },
    { name: 'bulk input', weight: 2, re: /\b(?:thousands? of|hundreds? of|\d{3,} (?:lines|pages|rows|entries|messages|emails)|pasted below|document dump)\b/i },
  ],
  research: [
    { name: 'currency', weight: 3, re: /\b(?:latest|newest|most recent|current|up[- ]to[- ]date|breaking|right now|as of (?:today|now|this week)|this (?:week|morning|month|year)|today'?s?|yesterday|tonight|recently announced|just (?:released|announced|published))\b/i },
    { name: 'news', weight: 3, re: /\b(?:news|headlines?|what happened (?:with|to|in)|announce(?:d|ment)|press release|election|stock price|share price|market (?:cap|price)|exchange rate|price of|how much (?:is|does|do) .{1,40}\b(?:cost|sell for)|weather|forecast|score|standings|box office|trending)\b/i },
    { name: 'web', weight: 3, re: /\b(?:search (?:the )?(?:web|internet|online)|look (?:it |this |that )?up online|google (?:it|this)|find (?:me )?(?:a |the )?(?:source|citation|link|article|website)s?|cite (?:a |your )?sources?|fact[- ]check|is it true that|verify online|what (?:does|do) the (?:docs|documentation|internet|web) say)\b/i },
    { name: 'version check', weight: 2, re: /\b(?:latest|current|newest) (?:version|release|stable)\b|\bwhat version (?:is|of)\b.{0,30}\b(?:latest|current|out|released)\b|\brelease (?:notes|date)\b|\bchangelog for\b/i },
    { name: 'who-is', weight: 1.5, re: /\b(?:who (?:is|was|won|owns|runs|leads)|when (?:did|does|will)|where (?:is|was)) \b/i },
  ],
  general: [
    // A node name alone is a weak cue (2.5): "debug the build on QUENCH" is coding, "price of a GPU for HAMMER" is research; "how is FORGE doing" adds the status cue below.
    { name: 'fleet', weight: 2.5, re: /\b(?:quench|forge|anvil|temper|hammer|crucible)\b/i },
    { name: 'echo-internal', weight: 3, re: /\b(?:sitrep|situation report|status report|fleet status|node status|cluster health|esh\b|sdk cap(?:abilit(?:y|ies))?|echo\.[a-z]+\.[a-z_.]+|crystal memory|crystal_|continuity fabric|\becf\b|arcanum|knowledge forge|echo prime|echo omega|throne room|personality forge|steward|sol gate|sovereign key|build queue|prompts\.(?:add|claim))\b/i },
    { name: 'status question', weight: 2, re: /\b(?:how(?: (?:is|are)|['’]s) (?:the |our |my )?(?:fleet|cluster|nodes?|gate|tunnel|services?|backups?|disk|gpu|memory|quench|forge|anvil|temper|hammer|crucible|everything|things)\b.{0,24}\b(?:doing|looking|today|right now|holding|going|tonight|this morning)|what(?:['’]s| is) (?:running|down|up|broken|pending|queued)|is (?:\w+ )?(?:up|down|online|offline|alive|healthy)\b|anything (?:on fire|broken|pending|urgent)|what happened overnight|where (?:are we|do we stand) (?:on|with))\b/i },
    // Operations on our own systems ("what happened to the deploy on ANVIL") are fleet questions, not web news.
    { name: 'own operation', weight: 3, re: new RegExp(
      /\b(?:what happened (?:to|with|on|during)|status of|how did) /.source
        + /(?:the |our |my |last night['’]s |this morning['’]s )?/.source
        + String.raw`(?:${OWN_OPERATION})\b`, 'i') },
    { name: 'personal', weight: 3, re: /\b(?:my (?:mom|mother|dad|father|wife|husband|son|daughter|kids?|children|family|friend|brother|sister|birthday|anniversary|health|doctor|therapist|medication|diagnosis|mortgage|rent|salary|paycheck|taxes|bank|savings|debt|budget|spending|schedule|calendar|appointment|feelings?|mood|sleep|diet|weight|workout))\b|\b(?:i(?:['’]m| am) (?:tired|exhausted|stressed|anxious|worried|sad|angry|frustrated|happy|excited|burnt out|overwhelmed|sick|unwell)|remind me|don['’]?t let me forget|i feel|i['’]m feeling|love you|miss you|proud of|how are you|good (?:morning|night|evening)|thank you|thanks echo|hey echo|(?:did|do|have) i spen[dt]|i spent|groceries|my (?:health )?appointment)\b/i },
    { name: 'conversation', weight: 1, re: [
      /\b(?:what do you think|your opinion|tell me about yourself|who are you|can you)\b/i,
      /\b(?:should i|let['’]s talk|chat|advice|recommend|suggest|brainstorm|idea)\b/i,
      /\bplan (?:my|our|the) (?:day|week|trip|evening)\b/i,
    ] },
  ],
};

/** Deterministic rule scoring. Code fences are blanked before the word rules so fenced code does not trigger research/personal cues. */
export function classifyTask(prompt: unknown): TaskClassification {
  const text = typeof prompt === 'string' ? prompt : '';
  const fenced = CODE_FENCE.test(text); CODE_FENCE.lastIndex = 0;
  const scan = text.replace(CODE_FENCE, ' ```code``` ').replace(WHO_WHERE_IS, '$1 is')
    .replace(FIGURE_OUT, 'fathom');
  const documentScan = GIVEN_TEXT.test(scan) ? scan : scan.replace(WEB_TEXT, '.');
  const privateTest = PRIVATE_TEST.test(scan);
  const codingScan = privateTest ? scan.replace(PRIVATE_TEST_VERB, 'mend') : scan;
  const scores: Record<TaskClass, number> = { coding: 0, long_context: 0, research: 0, general: 0 };
  const reasons: string[] = [];
  for (const task of TASK_CLASSES) {
    for (const rule of RULES[task]) {
      if (privateTest && NOT_FOR_PRIVATE_TEST.includes(rule.name)) continue;
      const target = rule.name === 'code fence' ? text
        : rule.name === 'document' ? documentScan : task === 'coding' ? codingScan : scan;
      if (![rule.re].flat().some(re => re.test(target))) continue;
      scores[task] += rule.weight; reasons.push(`${task}: ${rule.name}`);
    }
  }
  if (fenced) scores.coding += 1;
  // Very long input is long-context on its own, unless it is code (a pasted file belongs to coding).
  if (text.length > 6000) { scores.long_context += fenced || scores.coding >= 3 ? 0.5 : 3; reasons.push(`long_context: ${text.length} characters`); }
  // Raised only to the level that wins over web cues below, and never against a clear coding request.
  if (scores.general < 3 && scores.coding < 3 && FLEET_TODAY.test(scan)) {
    scores.general = 3; reasons.push('general: fleet today');
  }
  // Echo-internal and personal cues win over web cues: "latest FORGE gate status" is a fleet question, not news.
  if (scores.general >= 3 && scores.research > 0 && !/\b(?:news|headlines?|stock|price|weather|election|release notes?)\b/i.test(scan)) { scores.research = Math.min(scores.research, scores.general - 1); }
  const order: TaskClass[] = ['general', 'coding', 'long_context', 'research']; // tie-break: the private local model wins ties
  let best: TaskClass = 'general';
  for (const task of order) if (scores[task] > scores[best]) best = task;
  const sorted = [...TASK_CLASSES].map(t => scores[t]).sort((a, b) => b - a);
  const top = sorted[0], second = sorted[1] ?? 0;
  const confidence = top <= 0 ? 0.35 : Math.min(1, Math.round(((top - second) / (top + 1) + (top >= 3 ? 0.35 : 0.15)) * 100) / 100);
  return { task: best, confidence, reasons: reasons.filter(r => r.startsWith(best)), scores };
}
