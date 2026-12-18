# Plugin & Artifact Law packet — Boardroom (prepared, staged for registry write)

- Artifact: Boardroom module for `@echo-omega-prime/cli` (echo-cli)
- Branch: `agent/lyra-echo-boardroom-20261218`
- echo-universal registration entry (prepared):
  - id: `echo-cli-boardroom`
  - name: Boardroom — multi-CLI discussion rooms
  - variants: ships inside echo-cli (Claude / GPT / Gemini / Grok / chat seats
    reach it through the CLI and the SDK cap below)
  - capabilities: [`echo.boardroom.create_room`, `echo.boardroom.run_turn`, `echo.boardroom.close_room`]
- Echo SDK capability: `echo.boardroom` v1.0.0 (see
  `src/code/boardroom/capability.ts`; smoke test `boardroomSmoke` runs the
  full lifecycle on fake adapters and is covered by `tests/boardroom.test.ts`)
- ECF: every room emits an ECF-ready session record
  (`session-record.json`: repo, full commit SHA, room id, seats, decisions,
  actions) for capture by the continuity layer.
- Status: registration packet PREPARED in-repo. The live echo-universal
  registry write + ECF event emission happen through the governed registry
  path at merge time; they are not performed by this branch.
