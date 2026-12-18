# Prime systems: owner acceptance and recovery

The systems panel measures reachability. It does not certify a release or prove that a generation job completed. A parked fleet node stays parked.

## Configuration and expected evidence

- FORGE: check the model assigned to the hosted Workspace, not the desktop launcher. On the model host, verify the assigned data mount, model process, registry response, expected model identity and context. A healthy fleet node is insufficient. Verify an authenticated short chat on the approved model with no provider fallback.
- CertForge: the owner-only GET /api/prime/certforge/health checks the fixed public status route for the expected service and LIVE customer surface. NOT_READY remains visible and must not be treated as release approval. Obtain a separate verdict and signed evidence for the exact release.
- ShadowGlass: the read-only relay status request retries one timeout. A connected extension must still be reported. No action or generation request is retried.
- Music Forge: provision the approved gateway in Prime's network namespace or use an approved local forward. Set MFORGE_GATEWAY_URL on the Prime server to the verified loopback origin (HTTP, 127.0.0.1, explicit assigned port, no credentials or path). Never guess a port or point this at the public monitor or voice gateway. GET /api/prime/music-forge/health requires /health to report echo-mforge-gateway, echo-music-forge, a version, ok=true and status=ok, then /ready must report ready=true without conflicting identity or status. No job is submitted.

## Release and rollback

Record the existing compiled server, UI, runtime configuration and separately managed overlays by digest. Verify the reviewed base, release signatures, deployment window and rollback bundle. Deploy the compiled server and matching UI together, preserving those overlays. Check anonymous rejection, member rejection and owner results. Refresh twice and switch accounts in a test session: no old diagnostics should remain. Compare all twelve rows with fresh service results. Record failures without promoting this build.

On a regression restore the prior server, UI and configuration together using the approved deployment path. Recheck owner and member behavior and the previously available services. Keep the rollback bundle until acceptance is signed.
