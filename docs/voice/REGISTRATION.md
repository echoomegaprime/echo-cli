# Plugin & Artifact Law packet — Voice + Boardroom Order (prepared, staged for registry write)

- Artifact: Voice module + Boardroom formal order for `@echo-omega-prime/cli` (echo-cli)
- Branch: `agent/lyra-echo-voice-20261218` (stacked on `agent/lyra-echo-boardroom-20261218`, PR #40)
- echo-universal registration entry (prepared):
  - id: `echo-cli-voice`
  - name: Voice — gateway/ElevenLabs/Piper speech, per-seat voices, fuzzy wake word
  - variants: ships inside echo-cli (Claude / GPT / Gemini / Grok / chat seats
    reach it through the CLI and the SDK caps below)
  - capabilities: [`echo.voice.providers`, `echo.voice.speak`, `echo.voice.assign_voices`, `echo.voice.wake_check`]
- Echo SDK capability: `echo.voice` v1.0.0 (see `src/code/voice/capability.ts`;
  smoke test `voiceSmoke` runs on the fake provider and is covered by
  `tests/voice.test.ts`)
- Boardroom extension (same branch): `echo.boardroom` rooms gain formal
  order (recognition queue, time-box, seconds, votes by name, minutes) and
  optional voice mode + Bob's spoken seat, with no change to the
  `echo.boardroom` method set. Minutes land in `minutes.md` beside the
  transcript; motions and votes are in the ECF-ready `session-record.json`.
- ECF: boardroom session records (repo, full commit SHA, room id, seats,
  decisions, actions, motions, votes) remain the continuity artifact.
- Safety notes carried with the registration:
  - Default TTS route is the Echo Voice Gateway (local Chatterbox) via the
    Personality Forge MCP server, `confirm: "LOCAL"` only.
  - ElevenLabs is a configured adapter behind an explicit provider choice
    and a live credit check; zero credits until 2027-01-09.
  - No microphone capture exists in this artifact; HP Lyra node mics stay
    muted per Bob's 2026-12-17 order.
- Status: registration packet PREPARED in-repo. The live echo-universal
  registry write + ECF event emission happen through the governed registry
  path at merge time; they are not performed by this branch.
