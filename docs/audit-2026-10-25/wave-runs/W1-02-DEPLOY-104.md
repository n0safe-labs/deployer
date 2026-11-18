# DEPLOY-104

Status: done

Files:
- `apps/api/tier/fleet/src/modules/providers/code/github/services/github-webhook-dispatch.service.ts` — one private `previewNamingFor` used by open/update and close; close reads the project's `autoCleanupDays` TTL instead of the literal 168.
- `apps/api/tier/fleet/src/modules/providers/code/github/services/preview-ttl-cleanup.service.ts` — adds the daily orphan sweep (`runOrphanGc`, `ORPHAN_GC_INTERVAL_MS`) and forks it as a second labelled fiber alongside the 10-minute TTL sweep.
- `apps/api/tier/fleet/src/modules/providers/code/github/repositories/preview-environment.repository.ts` — `findOrphaned()`: active rows whose deployment failed/was cancelled, or whose row has no expiry at all.
- `apps/api/tier/fleet/src/modules/providers/code/github/services/preview-provisioning.service.ts` — `findOrphanedPreviews()` on the shape; `ExpiredPreview` now covers a sweep's expired-or-orphaned row.
- `apps/api/tier/fleet/src/modules/providers/code/github/services/preview-ttl-cleanup.service.spec.ts` — orphan-GC run and scheduling tests.
- `apps/api/tier/fleet/src/modules/providers/code/github/services/github-webhook-dispatch.service.spec.ts` — shared-naming test, TTL-from-project assertion.
- `apps/api/tier/fleet/src/modules/providers/code/github/services/preview-provisioning.service.spec.ts` — orphaned-preview projection test.

Behaviour:
- Create and cleanup resolve the preview name through the same function, so a PR close (and TTL sweep) always looks for the preview the open created; a custom `previewUrlPattern` is honoured on both paths instead of being dropped on close.
- The close decision's `ttlHours` comes from the project's `autoCleanupDays` (default 7 days in the store), not a hardcoded 168.
- A daily sweep destroys active previews nothing serves any more (failed/cancelled deployment, or a row with no expiry that the TTL sweep can never see) via the same `destroyPreview` teardown as a PR close: route removed, DNS record deleted, runner resource stopped, row deactivated.
- Teardown remains best effort per step and idempotent: an unknown preview id answers `alreadyGone`, a repeated close does not double-cancel.

Verification:
- `apps/api/tier/fleet`: `bun check --no-script` (integrator gate).
- Specs: `preview-ttl-cleanup.service.spec.ts` › "destroys every preview nothing serves any more", "collects orphans from the second fiber, independently of the TTL cadence", "carries on with the next orphan when one fails, and never fails its caller"; `github-webhook-dispatch.service.spec.ts` › "resolves the same name on open and close, custom URL pattern included", "cleans the preview when a pull request is closed"; `preview-provisioning.service.spec.ts` › "lists the orphaned previews (failed deployment, no expiry) for the daily GC".
- `findOrphaned`'s SQL is not exercised by a spec (no DB-backed repository suite in this workspace); its inputs are `deployments.status IN ('failed','cancelled') OR preview_environments.expires_at IS NULL` plus `is_active`.

Remaining:
- Runtime-side teardown (stopping the swarm service/container and removing a preview's volumes) stays with the per-PR trigger owner; fleet only calls `teardownPreview`/`teardownPreviewRun`. Not touched here to avoid a concurrent edit in `apps/api/tier/runtime`.
- The webhook controller never populates `previewUrlPattern`, so the pattern override is currently always the derived default; the shared function is ready for it when the controller/template wiring lands.
- Orphan GC runs daily at a fixed interval (no per-project override) — `autoCleanupDays` is the TTL for now.
