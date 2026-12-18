# Voice — shared speech module for the Echo CLI

Bob's order, 2026-12-18: wire ElevenLabs and Echo TTS into the CLI and the
IDE and the hearing stack — wake word with fuzzy logic, and formal order in
boardroom meetings. This module is the CLI half: a provider-pluggable voice
layer (`src/code/voice/`), boardroom voice mode + formal meeting order
(`src/code/boardroom/`), and the fuzzy wake-word matcher the hearing stack
consumes by spec ([WAKEWORD.md](WAKEWORD.md)).

## Providers

| Provider | Route | Status |
|---|---|---|
| `echo-gateway` (default) | Echo Voice Gateway via the Personality Forge MCP server (`echo_personality_synthesize`, provider `chatterbox`, `confirm: "LOCAL"` only) | Configured by `ECHO_VOICE_GATEWAY_MCP_CMD`. Local Chatterbox is the gateway's default engine. |
| `elevenlabs` | ElevenLabs REST (`/voices`, `/user/subscription`, `/text-to-speech/{id}`) | Configured adapter only — never an automatic fallback. Key from `ELEVENLABS_API_KEY` (Vault/env), never logged. |
| `piper` | Local Piper binary (`ECHO_PIPER_MODEL`, `ECHO_PIPER_BIN`) | The hearing stack's local engine. |
| `fake` | Tests/offline smoke | Writes a tiny silent WAV, records calls. |

STT: `command` provider (`ECHO_STT_CMD`, audio file in → transcript on
stdout) and a scripted `fake`. **Nothing in this module opens a microphone.**
Bob's spoken boardroom turn is transcribed from an audio file the host
supplies (`boardroom discuss --human-seat --human-audio <file>`); live mic
capture is a host integration point, and the HP Lyra node's mics stay muted
on Bob's standing order (2026-12-17).

### ElevenLabs credit guard

ElevenLabs has **zero credits until the 2027-01-09 reset** (2026-12-15
incident: 532,743.95 credits burned; goodwill review pending). Therefore:

- `voice speak --provider elevenlabs` first reads `/user/subscription`;
  with no credits remaining it reports `skipped` and synthesizes nothing.
- A live smoke is capped at one short sentence (≤ 300 chars).
- `boardroom discuss --voice --voice-provider elevenlabs` refuses to open
  the room unless the provider proves a key **and** remaining credits.
- All tests use fake fetch / fake providers. No test touches the live API.

## Usage

```sh
echo-code voice providers                 # status of every provider (no synthesis)
echo-code voice capability                # the echo.voice SDK capability
echo-code voice speak --text "Hello." --provider fake --out /tmp/hello.wav
echo-code voice wake-check --text "lira are you there"   # → matched, action: confirm
echo-code boardroom discuss --agenda "Ship decision" --voice \
  --seat claude:proposer --seat codex:critic --item "Risk" --item "Decision"
echo-code boardroom discuss --agenda "Ship decision" --human-seat \
  --human-audio /path/to/bob.wav
```

Voice mode: the chair speaks the agenda, agenda items, item summaries,
motions rulings and the close aloud; `--voice-seats` also synthesizes seat
turns. Every seat has its own voice (the chair's is always distinct).
Audio files land in `<room>/audio/`; every spoken record carries its
`audioRef` in the transcript. If the provider fails, the room degrades to
text-only with one system record — it never silently switches to a paid
provider.

## Formal order (board mode)

Enforced by the chair through `MeetingOrder` (`src/code/boardroom/order.ts`):

- **Recognition** — a seat speaks only when granted the floor, in queue
  order. Only the chair interrupts.
- **Time-box** — per-turn limit (`--turn-timebox`, default 120 s); the
  chair warns on overrun, on the record.
- **Motions** — a `MOTION:` needs a **second** from a different seat or it
  dies on the record.
- **Votes** — a seconded motion is voted **by name** (`VOTE: YES/NO/ABSTAIN`
  records per seat); majority of votes cast carries.
- **Minutes** — generated at close into `<room>/minutes.md`: decisions,
  action items, motions with outcomes, every vote by name, and Bob's
  spoken turns when he took his seat.

Brainstorm mode keeps diverge-then-converge; the chair still enforces turn
order and the time-box, but motions are not seconded or voted there.

## SDK capability

`echo.voice` v1.0.0 — `echo.voice.providers`, `echo.voice.speak`,
`echo.voice.assign_voices`, `echo.voice.wake_check`
(`src/code/voice/capability.ts`, smoke: `voiceSmoke`). Registration packet:
[REGISTRATION.md](REGISTRATION.md). IDE hooks are staged, not built:
[IDE-HOOKS.md](IDE-HOOKS.md).
