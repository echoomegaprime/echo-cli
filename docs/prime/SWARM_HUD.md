# Swarm HUD operations

This change requires the Prime source in the parent PR. Never release from an unreviewed branch. Neither the certified worker nor its service, roster, quarantine, staging area, ingress or Workspace service is part of the deployment.

## Access and cost

Sign in to Prime and choose Swarm HUD under the composer. The approved member sees only explicitly owned runs. The owner has no cross-member override. A historical run requires a separately verified author-to-run mapping via the offline grant function. Do not infer ownership from a filename. Links use /swarm/run/run_<32 hex>?t=<seconds>. The timeline replays measured call events; untimed output stays hidden until the end. No synthetic verdict fills a missing judge.

Set ECHO_SWARM_HUD_DIR to a private durable directory on the Prime host. Set ECHO_SWARM_TRACE_URL to the approved local HTTP loopback origin; provision ECHO_SWARM_TRACE_TOKEN separately as described in services/echo-swarm-trace/README.md. Only a Commander-approved comma-separated ECHO_SWARM_START_ROLES list, a positive ECHO_SWARM_DAILY_RUNS (global, UTC), and a valid ECHO_SWARM_RATE_SECONDS (per member, default 120) permit starts. Empty authority and zero budget are the defaults. Confirm the gate permits echo.fusion.maximalist.start. Block active or unknown recertification. A start reserves one daily slot before submission, up to $3; an ambiguous outcome is still charged against the limit. Do not replay it. Check hud-ledger.json and the gate receipt; inspect any abandoned lock before recovery.

Direct chat is separate. Only the pinned owner can manually use the fleet picker. Configure ECHO_PRIME_FLEET_CHAT=1 only with approved llm.invoke scope, access to the local current roster and metering approval. Stale rosters, disabled providers, session-only entries and judge-only entries must not become arbitrary direct calls. Direct requests never allow rerouting. The backup picker is single-use, only for a reported local outage, and uses a signed-in provider already available to Prime. Do not transfer browser or CLI credentials. No chat history or attachments are supplied for these single-message requests.

## Acceptance, release and rollback

From a clean reviewed SHA, run scripts/swarm-hud/anvil_test.sh all. Retain the printed evidence directory, browser screenshots and raw Lighthouse report. Browser trials use the two anonymized fixtures, not a production run. FPS measures browser animation callbacks during replay, not hardware GPU throughput. The live certificate badge refers to the underlying Swarm, not this HUD revision.

Before deployment, verify exact-SHA approvals, reserve a window, check the service unit and workstation permissions, record backups and rehearse recovery. Package compiled dist, matching UI including swarm-assets and package manifests on ANVIL. Preserve separately tracked live overlays. Use only an approved trace installer and the approved prebuilt Prime deployment script. Do not restart Workspace. Check anonymous 401, member restrictions, history and cross-account denial through the public origin. Check recertification again before the single approved paid smoke. Verify SSE, all panels, member isolation, replay and browser evidence; record the exact build and rollback digests. Never issue an extra run on timeout.

If any check fails, disable new submissions, retain the audit ledger including uncertain reservations, restore the recorded Prime application and configuration together, and follow the trace rollback in its README. Check existing sessions, owner chat and member pages. Do not roll the ownership ledger back to an earlier snapshot that loses submitted runs. Do not mark production accepted without an independent review, verified release evidence and a live receipt.
