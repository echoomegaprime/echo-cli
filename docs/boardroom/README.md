# Boardroom — multi-CLI rooms chaired by Echo

Bob's order, 2026-12-18: the Echo CLI can call in the Muse, Claude Code,
GPT/Codex, Gemini, Grok, Qwen Code, OpenCode and GitHub Copilot CLIs and let
them work and brainstorm together — full discussions and board-room meetings,
chaired by Echo itself.

## Usage

```sh
echo-code boardroom participants            # who is installed and reachable?
echo-code boardroom capability              # the echo.boardroom SDK cap
echo-code boardroom discuss \
  --agenda "Should we ship the redesign Friday?" \
  --mode board --turns round-robin --rounds 2 \
  --seat claude:proposer --seat codex:critic --seat qwen:builder \
  --item "Risk review" --item "Ship decision"
echo-code boardroom discuss --agenda "Name the new product" --mode brainstorm \
  --seat gemini:proposer --seat grok:critic --seat opencode:builder
```

Seats are `cli:role[:persona]`. Unavailable CLIs degrade out of the room with
the reason recorded in the transcript; the room runs with whoever is present.

## Modes

- **brainstorm** — diverge phase first (ideas only, criticism is refused by
  the chair's rules), then the chair summarizes and calls convergence
  (evaluation round).
- **board** — agenda items in order; seats may put `MOTION:` lines, the chair
  summarizes each item, and closes with `DECISION:` / `ACTION:` lines that are
  extracted into the session record.

Turn modes: `round-robin`, `chair-called` (proposers first), `open`
(everyone answers the running transcript).

## The chair

Echo chairs through the CLI's own local model path (Ollama, loopback-only,
same endpoint validation as ECHO Code). It frames the agenda, enforces the
mode rules, summarizes, and closes with decisions + action items.

## Formal order (board mode)

Board meetings run under formal order, enforced by the chair
(`src/code/boardroom/order.ts`): seats speak only when granted the floor,
in queue order; each turn is time-boxed (`--turn-timebox`, default 120 s,
chair warns on overrun); a `MOTION:` needs a **second** from another seat
or it dies; a seconded motion is **voted by name** and carries on a
majority of votes cast. Minutes are generated at close (see Records).
Brainstorm keeps diverge-then-converge with chair-enforced turn order.

## Voice mode + Bob's seat

`--voice` makes the chair speak the agenda, items, rulings and close
aloud through the shared voice module (`docs/voice/README.md`) — default
provider is the Echo Voice Gateway (local Chatterbox); every seat has its
own voice, the chair's distinct; audio lands in `boardroom/<room-id>/audio/`
and spoken records carry `audioRef`. `--human-seat` reserves Bob a seat:
his spoken turn (an audio file via `--human-audio`, transcribed by the
configured STT command — no mic is ever opened by the CLI) is recorded as
the principal's turn and appears in the minutes.

## Records

Each room writes, under the ECHO Code state dir (`boardroom/<room-id>/`):
`transcript.jsonl`, `transcript.md`, `minutes.md` (decisions, actions,
motions, votes by name), and `session-record.json` (ECF-ready:
repo, full commit SHA, room id, seats, decisions, actions, motions). If an ESH seat
exists for a CLI family, turns are attributed with that seat identity
(read-only discovery; ESH is never written to).

## Adapters

| CLI | Invocation | Verification |
| --- | --- | --- |
| muse | `muse exec <prompt>` | --help verified on QUENCH 2026-12-18 |
| claude | `claude -p <prompt>` | --help verified on QUENCH 2026-12-18 |
| codex | `codex exec --skip-git-repo-check -s read-only <prompt>` | --help verified 2026-12-18; detection also checks npm global shims (QUENCH PATH gap) |
| gemini | `gemini -p <prompt>` | documented; not installed on probed hosts |
| grok | `grok -p <prompt>` | documented; not installed on probed hosts |
| qwen | `qwen -p <prompt>` | documented; not installed on probed hosts |
| opencode | `opencode run <prompt>` | present on FORGE 2026-12-18; run mode documented |
| copilot | `copilot -p <prompt>` | present on FORGE 2026-12-18; -p mode documented |
