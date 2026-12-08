# Transport & streaming review — in-flight feature areas

**Date:** 2026-12-08 · **Branch:** `rewrite-v3` · **Mode:** audit-only (no code changed, no app run)

Scope: templates migration/transforms, synthetic status checks, project transfer, custom roles/shared
authz, and remote build servers. This is a transport/streaming review, not a feature review: polling
vs. the existing `liveSnapshot`/SSE primitives, HTTP deadlines/retries/cancellation, SSRF, native
Effect/Drizzle reuse, redaction, and test coverage. The tree was being edited by other agents while
this was read; line numbers cite the snapshot inspected during the audit.

**Verdict:** no P0 found. Six P1s and sixteen P2s; the table groups the P2s by theme. The strongest
theme is that the new reachability paths (template install, status probe, build-server status, access
scope picker) were built outside the deadline/cancellation primitives that already exist, and the new
screen reads either fan out or poll where one server-side read/stream would do.

## Summary

| # | P | Area | One line |
|---|---|---|---|
| 1 | P1 | Templates | Install's runtime peers go through the deadline-less `ServiceClient`; a timeout can orphan a managed database and a retry duplicates it. |
| 2 | P1 | Status checks | Probe host validation never resolves DNS; a verified public domain can point the fleet service at private/link-local HTTPS. |
| 3 | P1 | Status checks | A manual refresh is a synchronous full sweep; ~13 unresponsive targets already exceed the BFF's 15 s deadline. |
| 4 | P1 | Status checks / dashboard | The settings preview issues one `services.get` request per stored service. |
| 5 | P1 | Templates | The BFF template service is an 18-method one-to-one proxy, against the repo's explicit "BFF is not a proxy" rule. |
| 6 | P1 | Status page / BFF | The public status page reads project tables directly with `Effect.promise`: DB rejection is a defect, and every visitor scans all groups/services. |
| 7 | P2 | Build servers | BFF 15 s deadline equals the 15 s probe timeout, so a black-holed daemon is reported as an RPC timeout, not `reachable:false`. |
| 8 | P2 | Build servers | The probe timeout does not abort the dockerode request; no in-flight dedupe. |
| 9 | P2 | Build servers | The module claims one cache is shared by probe and every build, but builds use a disposable transport; status `checkedAt` is fresh when the probe was cached. |
| 10 | P2 | Status checks | The scheduler runs in every fleet replica, with no leader/lease, duplicating probes and samples. |
| 11 | P2 | Status page | Independent incidents/checks reads are serial, `generatedAt` changes every read, and the anonymous page has no cache/rate limit. |
| 12 | P2 | Access | The overview polls every 30 s from every tab; the scope picker is 1 + up to 50 environment calls. |
| 13 | P2 | Shared authz | Every process polls the full role catalogue every 30 s; the epoch is read but never used to skip the load. |
| 14 | P2 | Custom roles | Identity role/project-access code uses `Effect.promise` (defects, no abort) and constructs the shared capability source per call. |
| 15 | P2 | Project transfer | Deployment rules bypass `sanitizeForExport`; the document also exports the real source project id. |
| 16 | P2 | Project transfer | The edge advertises 2 MiB but the route body limit is 10 MiB and the check runs after the body is parsed. |
| 17 | P2 | Templates | Compatibility is gated on operator-typed node facts; the server never reads the node it will deploy to. |
| 18 | P2 | Tests | Transport paths are tested through fakes only (probe socket, cache destroy, forged `sourceConfig`, deployment-rule redaction). |

## Findings

### P1

**1. Template install's peer calls have no deadline, cancellation or idempotency — and a failure
cannot undo a managed database.**
Evidence: `apps/api/tier/project/src/modules/template/services/template.service.ts:967-1024` wraps
`databaseContract.create` and `deploymentContract.trigger` in `Effect.tryPromise`; the clients come
from `ServiceClient.clientForWithHeaders`
(`apps/api/shared/src/server/service-client.ts:141-145,246-264`), which uses a bare `OpenAPILink`
with no deadline, retry or `AbortSignal`. The cleanup at
`template.service.ts:1026-1038` deletes the project/service/installation rows but never calls the
runtime's `databaseContract.delete`. The BFF peer client does have a 15 s deadline
(`packages/service-client/src/registry/service-client.registry.ts:216-218`,
`packages/service-client/src/transport/service-fetch.ts:28`), so the edge aborts while the project
process can still be creating the database.
Impact: a slow database provision exceeds the BFF deadline; the user retries, the first call can
still commit, and an orphan database (and possibly a duplicate project/service) is left behind even
though the import report said it rolled back.
Fix / primitive: use `effectClientFor` + an explicit `Effect.timeout`, or the package
`withServiceDeadline` on the shared client; make create idempotent (caller key) and compensate with
the runtime delete on failure/interruption, not just row deletes. The existing `ServiceClient`
comment already names this distinction at `apps/api/shared/src/server/service-client.ts:59-62`.

**2. Status probe validates the host name but never resolves it — DNS-based private-address
probing is open.**
Evidence: `apps/api/tier/fleet/src/modules/status-checks/status-check-targets.model.ts:50-68` rejects
IP literals, `localhost` and a few suffixes, but accepts any other multi-label public name without
resolution; `status-check-probe.service.ts:203-209` repeats the same syntactic check before opening
`node:https` (`:105-193`). The platform already has the resolve-and-block-every-address guard:
`apps/api/shared/src/core/modules/notifications/ssrf.ts:103-158` (loopback, RFC1918, CGNAT,
link-local/169.254.169.254, IPv6 ULA/link-local, and every DNS answer).
Impact: a verified custom domain can resolve to a private HTTPS endpoint. The probe is blind (HEAD/GET,
body discarded) and HTTPS-only, but it still reaches internal :443 services and returns the peer
content for a site to trigger; the certificate issuer is surfaced to the authenticated operator view.
Fix / primitive: resolve before dialling and apply `blockedAddress`/`assertSafeNotificationUrl`'s
address policy (pinning the resolved address would also close rebinding); reject at
`buildProbeTarget` and again in `probeUrlAllowed`.

**3. Manual status refresh is a synchronous full sweep that can outlive the BFF deadline.**
Evidence: `apps/api/tier/fleet/src/modules/status-checks/services/status-checks.service.ts:244-251`
runs `runOnce` and only then reads the list; `runOnce` probes with a hard-coded concurrency of 4
(`:314-332`; the named constant `STATUS_CHECK_PROBE_CONCURRENCY` exists at
`status-checks.model.ts:48` but is unused). Each unresponsive target costs the 5 s probe timeout
(`status-checks.model.ts:45`). The BFF forwards this through the package client's 15 s default
deadline (`service-fetch.ts:28`).
Impact: with ~13 timed-out targets, the refresh needs 4 waves × 5 s = 20 s; "Run now" fails with a
timeout exactly when many services are down, while fleet keeps probing in the background.
Fix / primitive: return an accepted/refresh token and let the scheduler own the sweep, or run the
sweep in a forked job with progress via `liveSnapshot`; at minimum use
`STATUS_CHECK_PROBE_CONCURRENCY` (bounded, configurable) and a per-client deadline above the worst
case.

**4. The status settings preview is a browser-side N+1 read.**
Evidence: `apps/dashboard/src/domains/status-page/hooks.ts:32-44` builds one
`orpc.services.get` query per stored service with `useQueries`; `:66-69` refetches every one of them.
The screen mounts this at `apps/dashboard/src/app/(app)/settings/status-page/page.tsx:122`. There is
no batching in the dashboard client by design (`apps/dashboard/src/lib/orpc/index.ts:21`).
Impact: a status page with 100 services opens 100 HTTP requests, and the default focus/refetch
behaviour can replay all of them; one slow service delays the whole "pending" flag.
Fix / primitive: one bulk read (`services.list`/`ScreenReadService.listProjectServices`,
`apps/api/tier/bff/src/modules/shared/services/screen-read.service.ts:128-144`) composed into the
status-page payload, or a `liveSnapshot` stream from the BFF.

**5. The BFF template surface is a one-to-one proxy.**
Evidence: `apps/api/tier/bff/src/modules/template/services/template.service.ts:36-203` has 18 methods
that only `yield*` the project client; the controller does the same binding
(`apps/api/tier/bff/src/modules/template/controllers/template.controller.ts:22-220`). This is the
pattern `apps/api/AGENTS.md:37-39` names a design smell. The detail page then makes five separate
reads (`templates/[templateId]/page.tsx:70-83`: template, installations, migrations, compatibility,
validation), each crossing the extra hop.
Impact: every validation/preview/install call pays two network hops with two independent 15 s
deadlines, and the page has five round trips where the BFF could answer one screen payload. A single
project-service regression is reported twice (once at each hop) with no added value.
Fix / primitive: compose the template detail/validation payload in the BFF via
`ScreenReadService`/a template screen read, or move the routes off the BFF surface if they are truly
owner-surface only. Keep install as the one write that needs the edge gate.

**6. The public status page reads project tables directly, and `Effect.promise` turns a DB failure
into a defect.**
Evidence: `apps/api/tier/bff/src/modules/status-page/repositories/status-page.repository.ts:80-90`
selects every group row, `:99-114` the status settings, `:148-163` every service of the owner's
groups, all through `Effect.promise`. The port declares `unknown` as its error
(`status-page.port.ts:31-35`), but a rejected promise from `Effect.promise` is a defect, not a typed
failure; `optional` only folds the typed error channel. The procedure is anonymous
(`status-page.controller.ts:29-37`) and there is no cache.
Impact: a rejection from any of the three queries escapes as an unhandled defect (500) rather than a
typed `StorageFailure` the controller can classify; every visitor causes three broad scans and a
fleet fanout. This bypasses both the project service's entity ownership and the shared `storage()`
wrapper.
Fix / primitive: wrap each query in `storage(database, …)`
(`apps/api/shared/src/core/modules/database/storage.ts:24-32`) or a `StorageFailure`-shaped
`Effect.tryPromise`, and serve the public projection through the project service (or cache the
published tree with `liveSnapshot`). At minimum select only roots/owner rows, not the whole
`groups` table.

### P2

**7. Build-server status races its own deadline.** `build-server.probe.ts:22` allows a 15 s `/info`;
the BFF client's default is also 15 s (`service-fetch.ts:28`). On a black-holed daemon the BFF
deadline wins, so the useful `{reachable:false,error}` result the probe is designed to produce
(`build-server.service.ts:184-199`) is replaced by a generic RPC timeout. Give this screen a client
with `timeoutMs` above the probe timeout (the registry already supports per-instance overrides at
`service-client.registry.ts:63,216-218`), or lower the probe timeout.

**8. Probe/ping timeouts do not abort the socket.** `build-server.probe.ts:109-118` wraps
`engine.info()` in `Effect.timeout`, but `engine.info()` is `client.info()` with no signal
(`packages/docker/src/engine/docker-engine.ts:90`) and `ping()` is explicitly signal-less
(`:91-99`). Interruption stops awaiting, not the request. Repeated status opens can leave 15 s
requests queued on the cache's `maxSockets` pool (`remote-build-engine-cache.ts:66-70`).
Use the `fromAbortable`/`engineCall` pattern already used at
`packages/docker/src/engine/call.ts:14-21`, and dedupe in-flight probes (the 5 s result cache only
stores after completion, `build-server.probe.ts:78-84`).

**9. The build transport cache is only a probe cache, despite its documentation.**
`build-servers.module.ts:38` says "One keep-alive transport shared by the probe and every build", but
`build-server.selector.ts:95-97,149-152` creates a disposable transport per build via
`createDisposableRemoteBuildEngine` (`remote-build-engine.ts:125-141`), so builds never use
`RemoteBuildEngineCache`. This is two construction paths and an extra TLS handshake per build; the
cache's invalidation also cannot protect an in-flight probe from `agent.destroy`
(`remote-build-engine-cache.ts:76-79`). Either route the selector through the cache with a lease, or
fix the comment and delete the misleading "every build" claim.

**10. Status `checkedAt` is not when the probe ran.** `build-server.service.ts:197` stamps
`new Date()` on every read even when `probe.probe` returned the 5 s cached result
(`build-server.probe.ts:78-84`). An operator sees a fresh check time for a stale probe. Return the
probe's own timestamp (or the cache entry time) with the cached result.

**11. Status-check scheduler has no replica ownership.**
`status-check-scheduler.ts:59-84` forks one loop per process; the module provides it unconditionally
(`status-checks.module.ts:46-49`). With two fleet replicas every enabled service is probed twice and
two samples are inserted per interval, skewing uptime and doubling outbound traffic. The platform
already has a leader lease for singleton work (`apps/api/shared/src/core/modules/supervision/supervisors.module.ts:23-47`,
`ControlPlaneLeaderService`); gate the scheduler on the same mechanism, or make sample insertion
idempotent per `(service, interval)`.

**12. Concurrent status refreshes duplicate the same sweep.**
`StatusChecksService.refresh` (`status-checks.service.ts:244-251`) has no in-flight guard, so two
operators (or a refresh while the scheduled sweep runs) probe and insert the same services. A
single-flight key plus a `refresh` that returns the running result would avoid the duplicate.
The hard-coded 4 at `:331` should also be the named
`STATUS_CHECK_PROBE_CONCURRENCY` (`status-checks.model.ts:48`).

**13. Public status read is serial and its timestamp defeats change detection.**
`status-page.service.ts:98-127` awaits incidents, then checks, though the two are independent; use
`Effect.all` and keep the per-source `optional` results. `generatedAt` is regenerated on every read
(`:146`; fleet does the same at `status-checks.service.ts:217`), so a future `liveSnapshot` would
emit on every tick even when nothing changed. Compute it from the newest sample/settings change, not
the read clock. There is also no cache or rate limiter on the anonymous page; `liveSnapshot`
(`apps/api/shared/src/core/utils/live-snapshot.utils.ts:19-69`) is the primitive for one server-side
evaluation shared by every visitor.

**14. Access overview polls every tab instead of using an expiry-driven read.**
`apps/dashboard/src/domains/access/hooks.ts:28-35` sets `refetchInterval: 30_000` for the overview,
and `access-directory.service.ts:61-150` fans that tick out to eight identity calls (roles,
effective, four counts, invitations, step-up). The comment at `hooks.ts:31` justifies the interval
by the five-minute step-up window, but that is a known expiry, not a reason to poll for every tab.
Use `liveSnapshot` on the BFF or schedule one refetch at `stepUp.expiresAt` and invalidate the
`access` scope on mutations; the local `useAccessOverview` dedupes within a tab but each tab has its
own timer.

**15. The role scope picker is an unbounded fan-out.**
`access-roles.service.ts:53-117` reads 50 projects, then calls `listEnvironments` once per project
with `{ concurrency: 'unbounded' }`, then the fleet node list. The roles page mounts it separately
from the catalogue (`apps/dashboard/src/app/(app)/access/roles/page.tsx:47-52`), and `staleTime: 60_000`
(`apps/dashboard/src/domains/access/hooks.ts:105-112`) only bounds focus-triggered replays. With 50
projects that is 52 service calls for one picker. Compose one BFF scope-options read (project list
with environments, one node call), or bound concurrency and cache per root.

**16. The role catalogue refresh loads every table every 30 s, per process.**
`role-catalogue.loader.ts:53-110` reads `authz_epoch`, all built-in roles, all custom roles, all
grants and the app-config modes on every tick, even though the epoch is the cheap change signal.
`role-catalogue.module.ts:20-21,101-106` runs this `Effect.forever` loop in every service process
with no jitter. Each replica therefore performs six full reads every 30 s, and a catalogue edit is
still invisible elsewhere for up to 30 s. Read the epoch first and load only on change (or push the
change over the existing event bus); add `Schedule.jittered` if the poll remains.

**17. Identity role code loses cancellation and typed DB errors.**
`role.repository.ts:357,387,465,487,…` wraps every Drizzle call in `Effect.promise`; a rejection is
a defect and interruption cannot abort the query. `ProjectAccessService`
(`project-access.service.ts:38-42,51-55`) does the same and constructs a new
`ProjectScopeCapabilitySource.live(database)` for each call instead of reusing the installed source
(`apps/api/tier/bff/src/bff.module.ts:230-233`). Use `storage(database, …)`/`Effect.tryPromise` and
inject the shared source/port. This is the same failure mode as item 6, not a separate architecture.

**18. Project-transfer export does not sanitize deployment rules.**
`sanitizeForExport` (`document.ts:289-318`) is applied to group settings, provider/builder config,
env values, metadata, schedules and environment config, but the deployment-rule object is built
field-by-field and copied unredacted: `customCondition` and `customStrategyScript` at
`document.ts:1019,1024`, with no sanitizer call for `snapshot.deploymentRules`
(`:992-1031`). The test fixture has `deploymentRules: []` (`document.spec.ts:241`), so the path is
uncovered. Apply the same walker to the rule object (or explicitly declare those fields
non-secret) and add a rule fixture containing a credential-shaped field.

**19. The portable document still carries the real source project id.**
`document.ts:1067-1068` writes `source.projectId`, while the contract comment says source ids are
opaque keys, never ids an import would reuse
(`packages/contracts/project/modules/project-transfer/index.ts:44-47`). The exported file is
downloaded by an authorized user, so this is not an escalation, but it contradicts the stated
portability/redaction model. Omit the id or replace it with the checksum/key namespace.

**20. Import's 2 MiB promise is enforced after a 10 MiB parse.**
The gateway accepts up to 10 MiB of JSON, checked by `content-length` only
(`apps/api/shared/src/server/bootstrap.ts:122,124-150`); `ProjectsTransferService.assertUploadSize`
checks the 2 MiB document limit only after Nest has parsed
the body (`projects-transfer.service.ts:108-119`). The dashboard's `FileDrop` also reads the whole
file in the browser (`project-transfer-panel.tsx:318-330`,
`packages/ui/src/dashboard/input/file-drop.tsx:34-40`) with no size cap. Use a route-level
`jsonBodyLimit` (or the existing upload helper) at `PROJECT_TRANSFER_LIMITS.maxBytes`, and reject in
the browser before `file.text()`.

**21. Template compatibility is gated on operator-typed facts.**
`target-facts-panel.tsx:41-58` asks the operator to type architecture/engine/OS/images, and
`template.service.ts:790-799` uses that request body as the authority for install eligibility. A
caller can claim `arm64` for a host that is `amd64`; the server never reads fleet's node inventory.
The compatibility checks are honest about `unknown`, but the facts themselves are unverified. Read
the node facts from fleet (`nodesContract`/`listServers`) at least when a target is known, or label
the panel as a what-if preview and keep the install gate server-sourced.

**22. Template detail is five requests plus a server-side pure validation.**
`templates/[templateId]/page.tsx:70-83` runs template, installations, migrations, compatibility and
validation independently; `useTemplateValidation` (`domains/templates/hooks.ts:96-106`) sends the
whole stored row back to `template.validate`, although the rules are pure
(`template-rules.ts:113-195`). One composed detail read and a client-side validation of already
fetched data would remove four round trips. This is low risk but compounds item 5.

## What already works

- **Status redaction is schema-owned.** The anonymous projection is a separate schema
  (`packages/contracts/fleet/modules/status-checks/contracts.ts:123-144`) and the BFF mapper strips
  service ids, hosts and issuers (`status-page.model.ts:72-115`). The operator view is the only one
  carrying a host/error, and it is behind `edge:read` + platform roles.
- **The status probe has a real target guard and a bounded request.** No URL is accepted in any
  contract (`contracts.ts:9-15`), `buildProbeTarget` forces HTTPS and rejects traversal
  (`status-check-targets.model.ts:71-98`), the socket has a 5 s timeout
  (`status-check-probe.service.ts:179-183`), and GET is retried only for 405/501 (`:244-252`).
- **Build-server secrets are redacted and sealed.** The view carries only `has*` booleans
  (`packages/contracts/runtime/modules/build-servers.ts:247-263`), the store seals each PEM
  (`build-server.store.ts:152-181`), and the cache key includes URL, concurrency and every TLS value
  (`remote-build-engine.ts:43-56`). The dashboard status/config hooks do not poll
  (`apps/dashboard/src/domains/build-servers/hooks.ts:16-44`).
- **Project transfer has the right data-safety shape.** The document is checksummed and bounded
  (`document.ts:1146-1207`), import runs in one transaction with a rule-based rollback
  (`service.ts:1035-1057`), and the e2e suite covers export/import, skip/rename, rollback, tenant
  refusal and a move (`apps/api/tier/project/src/e2e/authenticated-workflows/project-transfer.e2e-spec.ts:21-248`).
- **Role writes are server-authoritative.** Rank, permission-subset, scope-manager and step-up checks
  all run in identity (`role.service.ts:394-426,483-571,760-889`), and the BFF only forwards. The
  dashboard's role model is pure and does not claim server authority (`role-model.ts:1-7`).
- **The BFF status page composes rather than proxies** and degrades per source, unlike the template
  BFF. The public page is explicitly outside `AuthGate` and uses the redacted BFF procedure.

## Test gaps / loose tests

- `status-check-probe.service.spec.ts:15-100` tests only injected `fakeRequest`; the actual
  `nodeHttpsRequest` (TLS certificate read, 5 s timeout, destroy path) and DNS resolution have no
  direct test. The "169.254.169.254" test proves literal-IP rejection, not the DNS case from item 2.
- `remote-build-engine-cache.spec.ts:47-55` calls `invalidate()` but never asserts
  `agent.destroy()` was called; the "destroys the transport" contract is only inferred. It also does
  not test concurrent `get`/probe calls.
- `build-server.probe.spec.ts:89-101` tests only the positive 5 s cache reuse; no test for a slow
  probe, in-flight dedupe, or `checkedAt` versus cached result.
- `template.service.spec.ts:103,247` always supplies a fixture `sourceConfig`; there is no test that
  a forged caller `sourceConfig` is ignored in favour of the stored row, despite the comment at
  `template.service.ts:507-511,661-666`.
- `project-transfer/document.spec.ts:241` has `deploymentRules: []`, so the unsanitized rule path in
  item 18 is not exercised; the "never carries a secret" test only checks literally named fixture
  values.
- `access-roles.service.spec.ts` covers list/create/assign/effective but not `scopeOptions`, so the
  1 + N environment fan-out has no regression test.

## Verification

Audit only: no application was run, no code was edited, nothing was committed or pushed. The only
intended write is this report.
