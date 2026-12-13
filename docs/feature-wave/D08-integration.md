# D08 — Support bundle and diagnostics: integration

Bundle D08 in the worktree `/Users/mathis/.local/share/opencode/worktree/dwave`
(branch `dwave`). Nothing here is committed; the primary applies the snippets
below, registers the module, and cherry-picks.

## What shipped (uncommitted)

**Feature 1 — one-click collection with redaction.** `DiagnosticsService`
(`apps/api/tier/bff/src/modules/diagnostics/`) assembles a bundle from real
sources: platform versions (the system-info constants + `process.version`),
node/service inventory (fleet `clusterContract.listNodes` + `ScreenReadService`),
recent errors (runtime logs over the readable services, error level only, 24 h
window), platform health (the `PlatformHealthServiceImpl` probe), effective
config (bounded process-env allowlist, secret values redacted, keys kept),
last deployment outcomes and recent platform-audit activity (DB reads). Every
section independently resolves to `collected`, `skipped` (not requested) or
`unavailable` (with a safe reason); a section payload is `null` iff it was not
collected, and collected payloads are scrubbed again before sealing. Redaction
is pure (`services/redaction.ts`) and tested against distinct `SENTINEL-*`
secrets in config entries, a password-bearing `DATABASE_URL`, log text and
`Authorization` headers; the specs assert no sentinel survives in the bundle
JSON or in the gunzipped archive.

**Feature 2 — archive, download, upload, support reference.** The bundle is
sealed as a real gzip tar (`manifest.json`, `bundle.json`, one
`sections/<id>.json` per collected section; hand-rolled ustar writer with a
fixed-point manifest and pinned gzip mtime for determinism) with SHA-256 and
size recorded on the `diagnostic_bundles` row beside the `bytea` archive. Each
bundle gets a short support reference (`SUP-XXXXXXXX`, unambiguous alphabet)
the operator can quote; the row records creator id/label and the current
upload state, and every upload attempt is ledgered in
`diagnostic_bundle_uploads`. Downloads are base64 through the same
admin-gated controller. Uploads go to a webhook
(`DIAGNOSTICS_WEBHOOK_URL`, optional `DIAGNOSTICS_WEBHOOK_AUTH`) or an
S3-compatible destination (`DIAGNOSTICS_S3_BUCKET` / `_ACCESS_KEY_ID` /
`_SECRET_ACCESS_KEY`, optional `_REGION` (default `us-east-1`), `_ENDPOINT`
(path-style) and `_PREFIX` (default `diagnostics/`); minimal local SigV4 PUT
because `@deployer/bff` does not depend on `@deployer/capabilities`). An unset
destination is a typed `not_configured` result — recorded in the ledger,
naming only the missing env vars — never a throw and never a fake success.

**Feature 3 — guided triage.** `deriveTriage` in
`apps/dashboard/src/domains/diagnostics/model.ts` is a pure function over the
bundle (fresh from collect or re-read via `get`): down required services from
the health section, recent changes merged from deployments + activity,
repeated errors grouped by service + normalized message with counts, and
suggestions labelled “Derived from this bundle: …” linking to the fixing
screen (`/logs`, `/releases`, `/settings/diagnostics`). Sections that were not
collected produce explicit unknowns, never invented findings; the screen
leads with “Derived from this bundle — a starting point for triage, not a
diagnosis.”

## Access

Every procedure (`list`, `collect`, `get`, `download`, `upload`) is gated
`requireAuth()` + `requirePlatformRole(['superAdmin','admin','operator'])`
(backups precedent) + exactly one `accessDelegated(...)` middleware stating
the BFF stores bundles in the platform database and no downstream service is
involved. The dashboard gates its controls with the resolvable capability
`settings:manage` via `useCan` (source:
`apps/dashboard/src/app/(app)/settings/webhooks/page.tsx`); the API remains
the boundary.

## Tables and ownership

| Table                       | Migration                | Owner | Notes                                                                                                                                                   |
| --------------------------- | ------------------------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `diagnostic_bundles`        | 0200 (+ indexes in 0202) | `bff` | `bytea` archive (no repo precedent; drizzle `bytea` verified), manifest + section summaries as jsonb index beside the archive, support reference unique |
| `diagnostic_bundle_uploads` | 0201                     | `bff` | Append-only attempt ledger; FK cascade to bundles; `(bundle_id, attempted_at desc)` index                                                               |

Migration dirs (timestamp order vs slot order): `20261213140000_0200_…`,
`20261213141000_0201_…`, `20261213142000_0202_…`. They sort before sibling
bundles' later-timestamp dirs but carry no cross-bundle dependencies; the
runner's ordering is still worth a glance at merge time.

## Integration snippets (apply in this order)

1. **Schema barrel** — `packages/schema/src/global/platform/index.ts`, after
   `export * from './deployment'`:
    ```ts
    export * from './diagnostic-bundle'
    ```
2. **Table ownership** — `packages/schema/src/ownership/table-ownership.ts`,
   after the C04 block (`platform_backup_runs: 'bff', upgrade_runs: 'bff',`):
    ```ts
    // D08: support diagnostic bundles and their upload-attempt ledger. The
    // BFF collects, stores and uploads them; no domain service owns them.
    diagnostic_bundles: 'bff',
    diagnostic_bundle_uploads: 'bff',
    ```
3. **Contract barrel** — `packages/contracts/bff/index.ts` (mirror backups at
   lines 7/107/172/243):
    ```ts
    import { diagnosticsContract } from './modules/diagnostics'   // after the declarative import (line 17)
    diagnostics: typeof diagnosticsContract                        // router type, beside `backups:` (line 107)
    diagnostics: diagnosticsContract,                              // bffContract router, beside `backups:` (line 172)
    export * from './modules/diagnostics'                         // barrel export, beside backups (line 243)
    ```
    This alone clears the dashboard's `orpc.diagnostics` type errors.
4. **BFF app module** — `apps/api/tier/bff/src/bff.module.ts` (mirror backups
   at lines 32/204):
    ```ts
    import { DiagnosticsModule } from './modules/diagnostics/diagnostics.module'
    // …in the imports array, beside BackupsModule:
    DiagnosticsModule,
    ```
    No further DI wiring: the clients port binds inside `DiagnosticsModule`.
    After wiring, run the contract-implementation / DI checks and the
    access-requirements ledger (diagnostics becomes “served” only then; the
    controller already declares one access middleware per procedure).
5. **Dashboard route registry** — run the dashboard `dr:build` to register
   `SettingsDiagnostics` → `/settings/diagnostics` from
   `apps/dashboard/src/app/(app)/settings/diagnostics/route.info.ts`
   (already authored to the/metering format).
6. **Settings nav** — `apps/dashboard/src/app/(app)/settings/settings-areas.ts`:
   import `SettingsDiagnostics` from `@/routes` (the file already imports
   `SettingsMetering` at line 38) and insert after the Metering & quotas
   entry (lines 245–252); `Activity` joins the existing lucide import:
    ```ts
    {
        href: SettingsDiagnostics(),
        title: 'Diagnostics',
        description:
            'Redacted support bundles: collect the platform state under one reference, download or send it, and triage what the bundle reports.',
        icon: Activity,
        group: 'platform',
    },
    ```
    The command-menu mirror in `lib/nav/nav.ts` is a separate surface.

## Validation (worker-run, scoped, sequential)

- Contract + schema: `bun check --no-script packages/schema/src/global/platform/diagnostic-bundle.ts packages/contracts/bff/modules/diagnostics.ts` → no type errors (4 files / 2 projects). Runtime import of the contract fails in this worktree only because `@deployer/orpc-utils` dist is unbuilt (pre-existing); typecheck resolves via source.
- BFF: `bun check src/modules/diagnostics` (package type-check form) → no type errors in 501 files at worker time. Manager re-run of the package-wide `bun check --no-script` after all workers: 49 errors in 19 files, **zero in diagnostics** (siblings/baseline only). Targeted vitest: `bun --bun vitest run src/modules/diagnostics` → **3 files, 16 passed** (redaction sentinel, tar round-trip, service: section degradation/skips, webhook + S3 uploaded/failed/not_configured, support-reference format and creator recording).
- Dashboard: `bunx vitest run src/domains/diagnostics/model.spec.ts` → **14 passed**. Dashboard typecheck is blocked only on the primary-owned wiring above (barrel + `dr:build`) plus the pre-existing dwave shim baseline (`@/lib/invalidation` etc., identical on untouched siblings).
- `bun check:access-requirements` → OK (pre-wiring; diagnostics registers once snippet 4 lands).
- Root `build:types` / turbo were not run (pre-existing `apps/relay` failure, per brief). No Docker.

## Degraded paths and known limits

- **Config section source:** `ConfigService.effective()` describes the node's
  platform configuration, not this BFF process's effective config, so the
  section reads a bounded, sorted process-env allowlist (`DEPLOYER_`,
  `BACKUP_S3_`, `DIAGNOSTICS_` prefixes + `NODE_ENV`, `DATABASE_URL`, `PORT`,
  capped at 200 entries, `source: 'process-env'`) with secret values
  redacted. If a settings-backed effective-config reader appears, swap the
  collector; the section shape does not change.
- **Inventory:** a real nodes reader exists (fleet listNodes); either leg
  failing marks the whole section `unavailable` rather than a partial list.
- **Failed collections** insert no row (assembly inserts `ready` rows only);
  the schema's `failed` status is available if partial-failure rows are
  wanted later. `upload.attemptedAt` on summaries derives from the newest
  ledger row (the bundles table has no attempted-at column).
- **GET reconstruction** decodes `bundle.json` from the stored archive (no
  payload column exists) and overlays the row's current upload state.
- **S3:** if the integrator prefers, `@deployer/capabilities`'
  `createS3Client` is a drop-in replacement for the local SigV4 signer once
  the dependency is added.
- The dashboard page has not been runtime-rendered (no server in scope);
  `/deployments` does not exist — failed-deployment suggestions link to
  `/releases`, verified against `apps/dashboard/src/routes/index.ts`.
