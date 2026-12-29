# Echo Code terminal

Start in the repository you want to inspect. The standalone binary is `echo-code`. The same terminal is available through the Echo CLI using `echo code`. In a shell where `echo` prints its arguments, use `echo-code` or the Node entry point below.

```sh
node dist/index.js code desk
node dist/code-main.js desk crew probe
node dist/code-main.js chat
```

On a workstation with the trusted FORGE SSH alias and a previously verified host key, use `echo-code chat --forge-sdk`. This connects the SDK reader to the existing Prime stdio bridge on FORGE on first use. The command runs a fixed Node entry point over SSH in batch mode. The client cannot select an arbitrary remote command or host. Credentials stay at the broker. This option leaves the current model, workspace, GitHub OAuth, Finisher and ESH on their existing transports. It does not connect a local model to a different inference endpoint.

Use `/desk` to see commands, `/details` for the last result, and `/exit` to close. Desk commands and output stay out of the model conversation. For scripts, use e.g. `echo-code desk --forge-sdk tracker plans FOREMAN`. The script returns JSON and exits with status 2 on a rejected request. Only interactive chat starts agents.

## One task across several agents

```text
/crew probe
/crew start claude codex qcoder muse -- Review the staged change and identify missing regression tests.
/crew list
/crew status ID
/crew output ID
/crew stop ID
```

Use a count such as `codex:2` to run separate instances. At most four tasks can be active in a terminal. The roster shows separate ESH sessions and short IDs. Probe checks installation only. A launch sends your task and allows the selected provider to inspect the current workspace under its own account and ESH policy. Provider usage may be metered. Review the workspace and task before you start.

Each request uses a fixed provider command and a fresh session. QCoder selects the configured FORGE Qwen 3.8 27B profile on Windows and local port 11501 on FORGE. There is no automatic provider substitution, grant or retry. Inspect the individual receipt with `/crew status ID` then `/details`. Output is untrusted. Stopping a local child cannot retract work already accepted by a remote service. On exit the terminal requests cancellation of its own active crew. Finisher orders have an independent lifetime.

## Finisher and build evidence

| Command | Result |
| --- | --- |
| `/builders` | Show the installed Finisher's shared builder count |
| `/builders 2` | Explicitly set the shared builder count to two, within the existing 1–4 range |
| `/finisher orders`, `/finisher order ID`, `/finisher asks`, `/finisher watch ID` | Existing native Finisher controls. Ctrl+C leaves a watch |
| `/tracker plans FILTER`, `/tracker plan ID` | Find plans and read a verified selection, gate, focus and blockers |
| `/tracker health`, `/tracker court` | Inspect Build Tracker and FOREMAN state |
| `/hephaestion health`, `/hephaestion describe`, `/hephaestion queue` | Inspect the service or its first ten queue entries |
| `/certforge health`, `/certforge status RUN_ID`, `/certforge verify RUN_ID` | Read existing certification evidence |
| `/github help` | Show GitHub Autonomy read commands |

The GitHub Autonomy reader requires the absolute path to a reviewed `mcp-remote/dist/proxy.js` outside the workspace in `ECHO_GITHUB_AUTONOMY_MCP_PROXY`. It uses the fixed OAuth endpoint. `/github status` opens the connection. Use `/github accounts`, `/github repo OWNER/REPO` and `/github cert OWNER/REPO FULL_SHA VERIFICATION_ID`. A PR read needs a compatible read operation in the MCP catalog. The adapter cannot create, approve or merge a PR.

## Memory and fleet

Use `/sdk search TEXT` and `/sdk show echo.capability.id` to inspect the live catalog. A listing alone gives no permission to invoke a capability. Use `/nexus`, `/ecf TEXT`, `/memory TEXT`, `/crystal TEXT`, `/knowledge TEXT`, `/brain TEXT`, `/swarm status` or `/maximalist capabilities` for named reads. `/maximalist result RUN_ID` checks the requested identifier. The Maximalist adapter recognizes the reconstructed profile. `/swarm brain` checks the SDK Swarm Brain identity and readiness with swarm.read.

The local Qwen model can request the on-demand discovery and memory tools when the operator explicitly starts `echo-code chat --echo-tools`. This permits sending model-generated queries to the selected broker and returning short excerpts to local inference. The CLI allows up to six calls and 30 seconds of tool execution per turn. Model generation and time waiting for approval do not count toward those 30 seconds. External models cannot enable this option. No model tool starts agents, changes builder counts, answers Finisher questions, writes memory or publishes work. Treat memory as historical evidence, check timestamps and confirm runtime state before acting.

## Ask an adviser

| Operator command | Requested adviser |
| --- | --- |
| `/ADVISERSWARM QUESTION` | Registered Swarm Brain over the SDK with a separate one-question approval and swarm.write grant |
| `/ADVISEASTRA QUESTION` | Codex with `gpt-6.3-astra` |
| `/ADVISEFABLE QUESTION` | Claude Code with `claude-fable-5-2` |

Lowercase works too. Only the typed question goes to the adviser. Advice does not authorize an action. The named provider may consume subscription usage. The command checks the installed model catalog, respects the ESH decision and never switches to another provider. A Swarm Brain answer alone does not establish consensus among multiple agents.

## Local model in Prime

The signed-in owner's local Qwen session in Prime uses the same reader in process when the server already has its SDK broker and the MCP tool family is enabled. A model can request e.g. `{"action":"tool","tool":"echo_cli","args":{"operation":"plan","query":"build-tracker-canonical-master"}}`. This uses one of the turn's tool calls. Returned data is untrusted and bounded. The reader exposes plan lookup, queue status, certification evidence, fleet health and SDK metadata. It accepts no shell command or provider prompt. Member, vendor and automatically routed turns do not receive this tool. No new HTTP route is needed.

Interactive chat defaults to FORGE Qwen 3.8 27B on loopback port 11501. On QUENCH use the verified launcher below. A different explicit model or ECHO_CODE_MODEL retains the local Ollama port unless an endpoint is provided. To select the installed gateway explicitly on FORGE, use the following command.

```sh
node dist/code-main.js chat --endpoint http://127.0.0.1:11501 --model huihui_ai/Qwen3.8-abliterated:27b --echo-tools
```

This specific loopback profile uses the gateway's JSON chat-completions endpoint. A different model ID, incomplete generation or invalid action fails closed without a second submission.

## Switch modes

Press **Shift+Tab** while typing in the main prompt or enter `/mode NAME`. The prompt names the active mode. Switching preserves the current line. Each process starts in Plan unless you choose a startup mode with `chat --mode NAME`. Manual approval prompts and running jobs do not accept mode shortcuts.

| Mode | Behavior |
| --- | --- |
| Auto | Allows inspection. Asks before staging an edit. |
| Plan | Reads and plans only. The model cannot stage an edit. |
| Bypass Permissions | Skips local read and staging prompts. Applying an edit remains a separate operator action. |
| Manual | Asks before each model action other than the final answer. |
| Echo Autopilot | Explicitly arms the installed session governor for local Qwen. Up to eight continuations on tasks from the current prompt. |

The existing `read-only` and `propose` flags remain available as Plan and Auto. `/mode bypass`, `/mode echo autopilot`, `/autopilot on` and `/autopilot off` are accepted. An unavailable or paused governor is shown as held. Changing modes never overrides ESH, tool scopes, secret exclusions or signed approvals.

For multiple tasks, enter `/tasks` and wait for the `task >` prompt. Type or paste one task per line. Enter `/end` on its own line to submit the block, or `/cancel` to discard it. The entire block goes to the model as one request. Each prompt accepts up to 12,000 characters. A block also has a 1,000-line limit and is discarded in full if too long. Unknown slash commands stay local. Lines inside it cannot trigger terminal commands. The terminal passes only the current exchanges to the installed governor. A continuation is generated for a matching unfinished item, never an answer to an operator question. A question, blocker, staged edit, interrupted turn, STOP control or duplicate delivery ends continuation. Leaving the mode disarms that session. The current adapter expects Echo Autopilot 2.1.0 under the installed Qwen extension on Windows or the Echo Universal checkout on FORGE.

### Verify the governor

Run `npm run test:autopilot-live` on an installed seat. This integration check exercises the actual engine and its STOP controls with a separate temporary state store. A missing engine fails the check. The portable Vitest suite tests only the host protocol and cannot establish engine readiness. Report both results separately.

### Windows on QUENCH

From the built repository, run `pwsh -NoProfile -File scripts\Start-EchoCode.ps1 -Workspace C:\path\to\repo` or use `-Check` to test model identity and Nexus without a model turn. The launcher requires the operator's trusted FORGE SSH alias and verified host key. It creates a session-only SSH forward bound to 127.0.0.1 on port 11501, checks the listening process and pinned model, and closes its own connection on exit. It refuses an occupied port. The launcher starts Plan mode with the local 27B model and on-demand tools. Session data defaults to `E:\ECHO_RUNTIME\quench\echo-code\sessions`. Supply `-StateDir` to choose another private data directory. Override the initial mode with `-Mode manual`, for example.

## Working on build plans

Type **work on build plans** or **/work** to open the canonical Build Tracker plan directly. **/work PLAN_ID** selects a plan and **/work status** shows live Finisher activity. On Windows, start with **-WorkPlans** to open the same check at launch. The optional **-LocalPort 11502** gives a second terminal its own verified SSH forward to the same FORGE model.

Echo shows the gate, next objective, blockers and Finisher activity. One confirmation covers the displayed read-only CLI roles and, for the canonical plan, an independent FORGE Finisher assessment. Each may use subscription quota. The assessment can test a proposed acceptance check in isolation. It cannot submit orders, edit production, merge or sign evidence. Review the results with Ctrl+O or /details. Existing orders stay under Finisher control.

The watch checks for changes every 45 seconds, with up to eight distinct objectives per confirmation. It stops for a hold, missing evidence, a decision, completion or an interrupt. Esc and Ctrl+C stop this group. A remote assessment may finish after disconnection. Check FORGE before retrying. Use /claude, /codex, /qcoder or /muse to give a single agent a task.

Shift+Tab cycles modes while preserving the draft. Use /auto, /plan, /bypass, /manual or /autopilot to select a mode. Type ? for shortcuts. Tab completes slash commands. Echo withholds pasted slash commands from both the terminal and the model. Use /tasks to submit a command as text. Type an agent alias followed by a space to paste task text, or paste into its task prompt. If a run is interrupted or gated, check existing work before using /work again. A fresh confirmation covers the missing roles only.
