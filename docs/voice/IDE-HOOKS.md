# Echo IDE voice hooks — STAGED design + patch plan (not built)

Status: **staged**. The IDE finish crew's work in `echoomegaprime/echo-desktop`
was still in flight when this was written (its report,
`echo-ide-finish-2026-12-18`, has open per-item sections and the Dec-9 plugin
stack — PR #28 Muse Bridge and follow-ons, PR #51 consolidation — is not
yet landed on the default branch `feat/p4_5-secharden`). Per instruction,
echo-desktop is **not touched** by the voice branch. This plan lands as a
draft PR on top of the finish crew's merged state.

## Shape (mirrors the house pattern)

The IDE has no third-party plugin loader; features ship as governed
capability-broker feature modules (the Muse Bridge pattern, PR #28).
Voice ships the same way: one broker module, `voice-panel`, brokered verbs
only — the renderer never holds provider keys and never opens a mic without
the brokered, user-gesture path below.

## Broker module: `voice-panel`

Verbs (broker → echo-cli voice layer / Voice Gateway):

- `voice.providers` → `echo.voice.providers` (status list for the panel)
- `voice.speak` → `echo.voice.speak` with the panel's selected provider +
  voice; returns an audio reference the panel plays through the app audio
  element (user-gesture initiated; no autoplay of generated speech without
  the readback toggle being on — see below)
- `voice.wakeCheck` → `echo.voice.wake_check` (same fuzzy matcher, same
  0.78 default threshold)
- `voice.assignVoices` → per-seat voices for an embedded boardroom view

## Panel UI (one new view, three controls)

1. **Push-to-talk button** — hold to record a spoken boardroom turn /
   command. Recording starts only on the press (a user gesture), stops on
   release; the clip goes to the broker, STT transcribes it, and the wake
   matcher gates it before anything is obeyed. A visible "listening"
   indicator is on while recording; there is no always-on listening mode
   in v1, and the HP Lyra node's muted-mics standing order is unaffected
   (this is the QUENCH desktop app, its own mic, Bob's own gesture).
2. **TTS readback toggle** — when on, boardroom chair output and selected
   text are read aloud through the configured provider (default gateway /
   Chatterbox; ElevenLabs selectable only with the credit check the CLI
   enforces). Default off.
3. **Wake-word settings** — phrase list (defaults: Lyra set + Forge set),
   threshold slider (0.5–1.0, default 0.78), accept/confirm behavior note,
   and a test box that runs `voice.wakeCheck` against typed text so Bob
   can see accept / confirm / reject before trusting it live.

## Patch plan (when the finish crew lands)

1. Branch `agent/lyra-ide-voice-panel-<date>` off the post-finish default
   branch head; confirm PR #51's consolidation (or its successor) is in.
2. Add the broker module beside the Muse Bridge module, same registration
   shape; wire the three verbs; fail-honest stub when no voice provider is
   configured (panel shows provider status, controls disabled with reason).
3. Add the panel view + the three controls; settings persist with the
   app's existing settings store (threshold + phrases + provider choice;
   never any key material).
4. Tests in the repo's existing harness style: broker verb tests with a
   fake voice backend (mirroring the bridge's injected-fetch tests),
   wake-check cases ported from `tests/voice.test.ts`, settings
   round-trip. Windows packaged e2e stays a QUENCH-side verification —
   it cannot run from the Linux build VM (finish crew's noted limit).
5. Registration: extend the `echo-cli-voice` packet with the IDE variant
   at merge time through the governed registry path.

## Open questions for Lyra/Bob at build time

- Should push-to-talk turns be wake-gated inside the IDE, or is the
  explicit button press itself the consent (recommended: press = consent,
  wake gate only for the future hands-free mode)?
- Readback default voice: chair persona (`echo`) vs a dedicated narrator
  persona.
