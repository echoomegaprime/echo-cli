# Fuzzy wake word — spec and integration contract

Implementation: `src/code/voice/wakeword.ts` (`matchWakePhrase`). Pure
function: transcript text in, verdict out. No audio, no I/O, no state.

## Contract

Input: one STT transcript **or** an n-best hypothesis list, plus options
`{ phrases?, threshold?, acceptAt?, searchTokens? }`.

Output:

```json
{ "matched": true, "action": "accept | confirm | reject",
  "phrase": "hey lyra", "score": 0.85, "hypothesis": "lira are you there" }
```

- `accept` — obey the utterance as a wake + command.
- `confirm` — matched, but fuzzy: fire the confirmation chirp and take a
  fresh confirming capture before obeying (the false-accept guard).
- `reject` — not a wake attempt; ignore.

## Algorithm (normative — ports must match)

1. Normalize: lowercase, strip non-alphanumerics to spaces, collapse spaces.
2. Search only windows **starting** within the first `searchTokens` tokens
   (default 6 — a wake alias buried in background speech is not obeyed).
   A window is the concatenation (spaces removed) of 1..(phraseTokens+1)
   tokens starting at that position, stopping once it exceeds the phrase
   concatenation length by more than 3 chars.
3. Score(window, phrase) = Levenshtein similarity
   `1 - dist / max(len)`. If the **phonetic keys** are equal (and the phrase
   is ≥ 3 chars), the score is raised to at most the confirm floor 0.85 —
   phonetic-only matches never auto-accept.
   Phonetic key: fold `ph→f`, drop `gh`, `ck→k`, `qu→kw`, `x→ks`, `y→i`;
   keep the first letter, drop remaining vowels, collapse repeats.
   (`lira` and `lyra` share a key — deliberately.)
4. Verdict: score ≥ `acceptAt` (default 0.90) → accept;
   ≥ `threshold` (default **0.78**, the Personality Forge conversation
   default, verified live 2026-11-17) → confirm; below → reject.

Reference cases (covered by `tests/voice.test.ts`):

| Input | Verdict |
|---|---|
| `Lyra` / `hey lyra, what time is it` / `echo speak` | accept |
| `Lira` / `Lyrah` / `lira are you there` | confirm |
| `turn the volume up please` / `the meeting starts at noon` | reject |
| `one two three four five six seven lyra` | reject (buried) |

## Who consumes this, and how

- **Boardroom** — Bob's spoken turn is only taken after a wake match when
  the host gates on it; the matcher is the gate.
- **CLI** — `echo-code voice wake-check --text "…" [--phrase …] [--threshold …]`
  prints the verdict JSON; `echo.voice.wake_check` is the SDK-cap form.
- **HP Lyra hearing stack** (Python, `lyra-wake` on the node + FORGE
  `lyra-stt`) — consumes STT transcripts exactly this way today (wake
  alias in the first tokens or the transcript is not obeyed; instant soft
  chime on wake — hearing repair, 2026-12-17). The Python side should port
  this algorithm 1:1 or shell out to `voice wake-check`; thresholds must
  stay aligned at 0.78 unless Lyra changes both sides together.
- **Personality Forge** — the plugin's server-side
  `echo_personality_detect_wake_phrase` implements the same contract
  against the Forge wake phrases (`convoai`, `echo convoai`, `echo speak`,
  `echo talk`, default threshold 0.78). This module's defaults include
  those phrases plus Lyra's (`lyra`, `hey lyra`, `okay lyra`, `ok lyra`).

**Standing order:** the HP node's microphones are MUTED (Bob, 2026-12-17).
This spec wires code only — nothing here unmutes, enables, or starts any
live listening on any node.
