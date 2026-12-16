# G03 integration — storage, DB & secrets services

Bundle **G03** of the G-wave roadmap (`docs/feature-wave/G00-roadmap.md`): app storage volumes + workload-bound
presigned GET/PUT; bucket credential-ref redemption + short-lived STS lease; managed DB connection helper + rotate
credentials; ephemeral DB branches with workload TTL/quota; scoped secret metadata/read/rotate + step-up audit.

Worktree: `/Users/mathis/.local/share/opencode/worktree/gwave`, branch `gwave`, HEAD `c34e7c23c` (includes F01–F10
and concurrent G01/G02/G06/G07/G08/G09/G10 edits). Nothing committed or pushed. Only G03-owned files were edited;
primary applies the shared-file snippets below and regenerates root BFF OpenAPI snapshot/lockfile/CI gates.

## Status

- **Done** for the five G03 runtime-app features (contracts/registry/protocol vectors/SDK, schema migrations, node-agent
  runtime door + idempotency redaction, runtime-tier domain routes/services/repositories, tests).
- **Primary follow-ups**: schema global barrel exports + table ownership entries below; regenerate BFF OpenAPI snapshot;
  run final root validation. No new dependencies or root module registrations are required.

## Slots and tables claimed

- **0278** `packages/schema/migrations/global/20261216003900_0278_runtime_app_audit_events/migration.sql`
    - `runtime_app_audit_events` (Drizzle `packages/schema/src/global/runtime/runtime-app-audit.ts`): tenant/workload
      context, `action`, `resource_type`, `resource_id`, `outcome` (`allowed|denied|failed`), `reason`, `request_id`,
      `traceparent`, `lease_id`, non-secret `metadata` jsonb, `created_at`; org/service/action indexes. Never stores
      secret values.
- **0279** `packages/schema/migrations/global/20261216004000_0279_runtime_app_storage_credential_leases/migration.sql`
    - `runtime_app_storage_credential_leases` (Drizzle `runtime-app-storage-lease.ts`): workload/deployment/bucket/prefix,
      `access_key_id` (for revocation only — no secret/session token columns), status
      `active|expired|revoked|failed`, `issued_at`, `expires_at`, `revoked_at`, `last_error`; partial unique index
      enforces one active lease per org/service/deployment/bucket; status/expiry indexes.
- **0280 is reserved and intentionally unused** (no migration): managed DB bindings reuse `managed_databases` +
  `database_operations`; no branch attribution migration needed.
- **0281 is reserved and intentionally unused** (no migration): branch ownership/TTL/quota attribution lives in existing
  `database_branches.metadata` (`owner`, `serviceId`, `deploymentId`, `cloneOfBranchId`) and `expires_at`;
  `DatabaseBranchModule`'s existing sweeper enforces TTL expiry.
- **0282** `packages/schema/migrations/global/20261216004300_0282_runtime_app_secret_grants/migration.sql`
    - `runtime_app_secret_grants` (Drizzle `runtime-app-secrets.ts`): org/project/environment/service-scoped grant per
      `secret_ref` with `allow_read`, `allow_rotate`, `step_up_required`; unique scope+ref index with COALESCE nullable
      scope columns, ref length check.
    - `runtime_app_secret_leases`: workload/ref/kind/action (`read|rotate`) lease ledger with status
      `active|used|expired|revoked|failed`, issued/expires/revoked/used timestamps, reason/metadata; no value/secret
      columns; scope+ref+action+status and status/expiry indexes.

## Shared-file snippets (primary applies)

### 1. Schema global barrel (`packages/schema/src/global/runtime/index.ts`)

Append:

```ts
export * from './runtime-app-audit'
export * from './runtime-app-secrets'
export * from './runtime-app-storage-lease'
```

The migration specs and runtime-tier source import these modules via the existing `@deployer/schema/*` deep export
(`@deployer/schema/global/runtime/runtime-app-*`), so no `packages/schema/package.json` change is needed. Note: the
shared `table-ownership.spec.ts` currently passes because the new tables are not yet in the global barrel; exporting
them requires the ownership entries below in the same change.

### 2. Schema ownership (`packages/schema/src/ownership/table-ownership.ts`)

Add to `TABLE_OWNERSHIP` (runtime is sole writer and reader; no `SHARED_TABLES` entries needed):

```ts
// G03: runtime app audit ledger (storage/database/secret app operations; never secret values).
runtime_app_audit_events: 'runtime',
// G03: runtime app storage credential lease ledger (no secret columns).
runtime_app_storage_credential_leases: 'runtime',
// G03: runtime app secret grants and read/rotate lease ledger (no secret value columns).
runtime_app_secret_grants: 'runtime',
runtime_app_secret_leases: 'runtime',
```

### 3. BFF OpenAPI snapshot

- Re-run `bun --bun scripts/generate-openapi.ts`. No BFF module/barrel edits: `runtimeAppContract`'s policy schemas use
  `runtimeFeatureSchema` / `runtimeScopeSchema`, whose enums gained `database`, `secrets` and the new scopes, so the
  snapshot enums change. `runtimeAppProcedureIds` is derived automatically from the registry.

### 4. Dashboard literal allowlist / nav

- Dashboard edits are pure `.ts` model/spec only (`src/domains/runtime-app/model.ts` gained `usage`, `database`,
  `secrets` feature copy and labels for all new scopes). No TSX/nav/route changes; no allowlist entry needed.

### 5. Node-agent runtime transport / package dependencies

- No `package.json` / `bun.lock` changes: all imports already resolve through existing workspace deps.
- `apps/api/tier/node-agent/src/transport/runtime-transport.module.ts` composes the new `storage`, `databases`,
  `secrets` routers and providers in place (same file updated by G01/G02). `runtime-transport.spec.ts` compares the full
  OpenAPI document against `protocol/openapi.json` — already regenerated and drift-clean.
- Runtime tier module wiring is inside the owned `apps/api/tier/runtime/src/modules/runtime-app/runtime-app.module.ts`
  (imports existing `DatabaseBranchModule`, `StorageBucketsModule`, `CoreDockerModule`, `BackupDestinationModule`; no
  root `app.module.ts` edit). `RuntimeAppRouteModule` is already registered by primary per G01 snippet.

### 6. Generated protocol/SDK artifacts

Already regenerated and checked in the worktree: `protocol/openapi.json`, `protocol/schema/*.json` + `manifest.json`
(19 new schema files; 56 schemas + manifest), `protocol/vectors/*.json` (32 new → 121 total),
`packages/runtime-sdk/API.md`, `docs/protocol/runtime-v1.md`.

## Feature summaries

### 1. App storage volumes + workload-bound presigned GET/PUT

- Procedures: `storage.volumes` GET `/v1/storage/volumes` (scope `storage.read`, feature `storage`);
  `storage.presignGet` POST `/v1/storage/presign/get` (`storage.read`, mutation);
  `storage.presignPut` POST `/v1/storage/presign/put` (`storage.write`, mutation).
- Domain: `runtime-app.storage.service.ts` + `runtime-app.g03.rules.ts` resolve the workload's own storage
  binding from persisted `deployments.metadata.storageBinding`, `releaseManifest.source` storage config and service
  metadata, strictly from verified claims. `GET volumes` returns mount path/type/name/readOnly plus free-space as typed
  `{status:'unknown', bytes:null, reason:'engine_stat_unavailable'}` when no engine stat is available (never fabricated
  zero); S3 bindings expose `objectStore` metadata without access keys/secrets. Presign resolves bucket/prefix strictly
  from the binding (project-owned ready bucket), validates key (no leading slash/control/backslash/`.`/`..`), enforces
  prefix containment on the joined key, TTL 10–3600s, persisted per-workload presign quota (120/min) → 429
  `RESOURCE_EXHAUSTED` `quota_exceeded`, audit `storage.presign.get|put` (allowed/failed, no URL/secret), and typed
  `503 not_configured` when object storage config unavailable / `503 storage_provider_unavailable` / `412
storage_binding_missing|storage_binding_unavailable|bucket_not_ready`. Presign responses are persisted as a redacted
  idempotency marker (`idempotency_replay_unavailable` on replay) so signed URLs are not kept in the node SQLite store.
- Node-agent service `runtime-storage.service.ts`; SDK `storage.volumes`, `storage.presignGet`, `storage.presignPut`.

### 2. Bucket credential-ref redemption + short-lived STS lease

- Procedure: `storage.credentialRedeem` POST `/v1/storage/credentials/redeem` (`storage.write`, feature `storage`,
  mutation).
- Resolves the own workload binding's bucket; accepts only the exact own ref `storage-bucket:<bucketId>` (foreign/wrong
  ref → 404 `ref_not_bound`, no bucket disclosure; cross-workload binding mismatch → 403 `workload_scope_mismatch`).
  Mints short-lived credentials via existing `BucketCredentialIssuerPort`/MinIO STS (`AssumeRole` scoped to bucket
  prefix), default TTL 900s, max 3600s; persists `runtime_app_storage_credential_leases` (access key id only, expiry,
  status); revokes prior active leases for the same workload/bucket (`status revoked`, `revoked_at`, best-effort
  `revokeBucketCredentials`, returned as `revokedPriorLeaseIds`); issuer unsupported/unconfigured → 412 `not_configured`,
  issuer thrown/unavailable → 503 `storage_provider_unavailable`, lease store failure → 503
  `storage_lease_store_unavailable`. Secret material (`secretAccessKey`/`sessionToken`) only exists in the redeem
  response, never in audit/errors/leases/redacted idempotency cache.
- SDK `storage.redeemCredential`.

### 3. Managed DB connection helper + rotate credentials

- Procedures: `databases.list` GET `/v1/databases` (`database.read`, feature `database`); `databases.connectionHelper`
  GET `/v1/databases/connection-helper` (`database.read`); `databases.rotateCredentials` POST
  `/v1/databases/rotate-credentials` (`database.write`, mutation).
- Own bindings are `managed_databases.service_id = claims.serviceId` within the project; list returns safe metadata only
  (id/name/engine/status/databaseName/username/host/port/publicPort/credentialRef `managed-database:<id>`) — no password
  columns selected. Connection helper yields the shipped `buildDatabaseConnectionHelper` placeholder (`<password>`
  template/env/commands, no secret). Rotate delegates to `ManagedDatabaseLifecycleService.rotateCredentials({databaseId,
actor: claims.sub})` with audit `database.rotate_credentials` and persisted `database_operations` row; response carries
  operation metadata only (never password). Engine unsupported (e.g. redis) → 412 `engine_unsupported`; provider refusal
  (`credential_rotation_failed`, `database_not_ready`, engine/exec failure) propagated as typed 412; store unavailable
  503 `database_store_unavailable`; foreign/missing DB → 404.
- SDK `databases.list`, `databases.connectionHelper`, `databases.rotateCredentials`.

### 4. Ephemeral DB branches with workload TTL/quota

- Procedures: `databases.branches.list` GET `/v1/databases/branches` (`database.read`); `databases.branches.create` POST
  `/v1/databases/branches` (`database.write`, mutation); `databases.branches.delete` DELETE
  `/v1/databases/branches/{branchId}` (`database.write`, mutation).
- Own source DB required (optional `sourceDatabaseId` defaults only when workload owns exactly one DB; ambiguity → 400
  `database_id_required`; foreign/non-own → 404). Unsupported engine → 412 `engine_unsupported`; unsupported layout
  (PITR / non-live layout) → 412 `branch_source_unsupported`. Workload TTL defaults 3600s (contract bounds 60s–30d), quota
  max 5 active non-deleted branches per workload/source → 429 `RESOURCE_EXHAUSTED` `quota_exceeded`. Branch rows are
  created via existing `DatabaseBranchService.create` with `expires_at` + owner metadata
  `owner: workload:<serviceId>:<deploymentId>`, `serviceId`, `deploymentId` (clone rows store `cloneOfBranchId`;
  secrets filtered by existing metadata builder). Only own-owned branches are listed/deleted; connection is a REF
  (host/port/database/username/credentialRef `managed-database-branch:<id>`, no password) and null when not usable.
  TTL cleanup uses existing `DatabaseBranchModule` sweeper `expireDue` + `expireWorkloadBranches` helper. Audit
  `database.branch.create|delete`. Unavailable engine/storage → 503 `provider_unavailable`; name conflict → 409
  `name_conflict`.
- SDK `databases.branches.list`, `databases.branches.create`, `databases.branches.remove`.

### 5. Scoped secret metadata/read/rotate + step-up audit

- New feature `secrets`; scopes `secrets.metadata`, `secrets.read`, `secrets.write`, `secrets.rotate` added to the
  registry/catalogue (`secrets.write` reserved in the vocabulary; no procedure currently uses it).
- Procedures: `secrets.list` GET `/v1/secrets` (`secrets.metadata`); `secrets.read` POST `/v1/secrets/read`
  (`secrets.read`, mutation); `secrets.rotate` POST `/v1/secrets/rotate` (`secrets.rotate`, mutation).
- Own refs only: `env:<KEY>` (service row shadows environment row; only own org/environment/service),
  `secret:<name>` (project `secret_references` binding in own environment), external refs (`vault://`, `infisical://`)
  present in own env values, and platform-secret-bound values (`platform-secret:<key>` / `platform://`) classified with
  typed refusal. Metadata list never returns values; `includeValues=true` is refused 403 `bulk_read_forbidden`, as is a
  multi-ref `secret:read` request. Effective `runtime_app_secret_grants` (org < project < environment < service
  specificity) can deny read/rotate (403 `forbidden`) or require step-up. Step-up required → 412 `step_up_required`
  naming dependency `identity-step-up` + manual path (workload assertions cannot carry a passkey step-up; operator
  console path), audited denied. Platform-secret binding → 412 `platform_secret_binding` naming dependency
  `platform-secrets` + manual path `Operator settings → Secrets`. External provider read resolves via the registered
  provider adapter; missing/failing/empty provider → 503 `provider_unavailable` naming dependency/manual path.
  External/dynamic rotation unsupported → 412 `unsupported`. Rotation generates a new random value, conditionally
  updates `environment_variables` value/previousValue/version/rotatedAt (optimistic version; conflict → 409
  `rotation_conflict`), revokes prior leases and issues an active rotate lease, audit `secrets.rotate` (version only,
  never value). Read issues/uses a read lease, audits `secrets.read`, and its response is never persisted in idempotency
  cache (redacted marker; replay returns 409 `idempotency_replay_unavailable`). `runtime_app_secret_leases` has no value
  columns; `runtime_app_audit_events` records action/resource/lease/outcome only.
- SDK `secrets.list`, `secrets.read`, `secrets.rotate`.

## New procedures / features / scopes / vectors

- **Features added:** `database`, `secrets` (plus existing `storage`; `RUNTIME_SERVED_FEATURES` now 11).
- **Scopes added (8):** `storage.read`, `storage.write`, `database.read`, `database.write`, `secrets.metadata`,
  `secrets.read`, `secrets.write`, `secrets.rotate` (catalogue now 18).
- **Runtime procedures added (13; 35 total):** storage.volumes, storage.presignGet, storage.presignPut,
  storage.credentialRedeem, databases.list, databases.connectionHelper, databases.rotateCredentials,
  databases.branches.list, databases.branches.create, databases.branches.delete, secrets.list, secrets.read,
  secrets.rotate. `runtimeProcedureRegistry` method union widened to include `DELETE`.
- **Domain app routes added (13):** `/app/v1/runtime/{storage/volumes,storage/presign/get,storage/presign/put,
storage/credentials/redeem,databases,databases/connection-helper,databases/rotate-credentials,databases/branches
(GET/POST),databases/branches/{branchId} (DELETE),secrets,secrets/read,secrets/rotate}`.
- **Protocol vectors:** 32 new (`unary-*`, `auth-*`, `error-*` for storage/database/secret) → 121 total; conformance
  121/121 pass.
- **JSON schemas:** 19 new definitions → 56 schemas + manifest (57 files). OpenAPI regenerated (all new `/api/v1/...`
  paths incl duplicate `/api/v1/databases/branches` GET/POST and DELETE `/api/v1/databases/branches/{branchId}`).

## Idempotency redaction

Node-agent `RuntimeIdempotencyService.run` gained optional `persistResponse?: boolean`. When `false` (used by
`storage.presignGet`, `storage.presignPut`, `storage.credentialRedeem`, `secrets.read`), the completion marker is
`{"redacted":true}` with status 204; a replay with the same key returns 409 `CONFLICT` reason
`idempotency_replay_unavailable` (no secret/URL persisted or replayed). In-progress dedupe and body-conflict detection
still apply. Other G03 mutations (`databases.rotateCredentials`, `databases.branches.create|delete`, `secrets.rotate`)
persist normally (responses carry no passwords/secret values).

## Typed refusals / degraded paths

- Storage: 400 `invalid_storage_key`, `key_outside_prefix`, `invalid_ttl`, `invalid_content_type`,
  `invalid_presign_input`; 403 `workload_scope_mismatch`; 404 `ref_not_bound`; 412 `storage_binding_missing`,
  `storage_binding_unavailable`, `bucket_not_ready`, `not_configured`; 429 `quota_exceeded`; 503 `not_configured`,
  `storage_provider_unavailable`, `storage_lease_store_unavailable`, `storage_store_unavailable`; volume free space
  `unknown`/`engine_stat_unavailable` (never 0/healthy).
- Databases: 400 `database_id_required`, `ttl_out_of_bounds`, `invalid_branch_input`; 404 `database_not_bound`,
  `database_not_found`, `branch_not_found`; 409 `name_conflict`; 412 `engine_unsupported`, `branch_source_unsupported`,
  `credential_rotation_failed`, `database_not_ready`, `branch_not_ready`, `branch_expired`, `branch_create_failed`,
  `branch_delete_failed`, `branch_delete_conflict`, `unsupported`; 429 `quota_exceeded`; 503 `provider_unavailable`,
  `database_store_unavailable`, `storage_store_unavailable`.
- Secrets: 400 `invalid_secret_ref`; 403 `bulk_read_forbidden`, `forbidden` (grants), auth `scope_missing`; 404
  `secret_not_found`; 409 `rotation_conflict`; 412 `step_up_required` (dependency `identity-step-up`),
  `platform_secret_binding` (dependency `platform-secrets`), `unsupported` (external/dynamic rotation); 503
  `provider_unavailable`, `store_unavailable`, `audit_unavailable`.
- External dependencies absent: object storage config → typed 412/503 `not_configured`; MinIO STS unsupported/external
  S3 → 412 `not_configured`; Docker/lifecycle engine unavailable → 412/503 typed; external Vault/Infisical provider →
  412 `unsupported` for rotate, 503 `provider_unavailable` for read; platform-secret store → 412
  `platform_secret_binding` (no silent copy/read); step-up → 412 `step_up_required` (identity-owned, no workload
  assertion proof).

## Validation run (scoped; no tsc/builds/installs/lint)

All commands run from the worktree with `PATH="$HOME/.bun/bin:$PATH"`:

- `cd packages/contracts/runtime-app && bun --bun vitest run` — 8 files, 77 tests passed.
- `cd packages/contracts/runtime-protocol && bun --bun vitest run` — 5 files, 34 tests passed;
  `bun --bun packages/contracts/runtime-protocol/scripts/check-drift.ts` — in sync;
  `bun --bun packages/contracts/runtime-protocol/scripts/conformance.ts --fake-agent --json` — 121/121 pass, 0 fail.
- `cd packages/runtime-sdk && bun --bun vitest run` — 11 files, 123 tests passed;
  `bun --bun scripts/generate-api-reference.ts --check` — exit 0.
- `cd packages/schema && bun --bun vitest run src/global/runtime/runtime-app-services-migration.spec.ts
src/global-migrations.spec.ts` — 2 files, 14 tests passed; `src/ownership/table-ownership.spec.ts` — 1 file, 13
  tests passed (pre-barrel export; apply ownership snippet with the barrel export).
- `cd apps/api/tier/runtime && bun --bun vitest run src/modules/runtime-app` — 14 files, 166 tests passed.
- `cd apps/api/tier/node-agent && bun --bun vitest run` (20 owned runtime specs incl `runtime-foundation`,
  `runtime-transport`, gateway/storage/databases/secrets/controller/idempotency/quota/policy/service specs,
  `--hookTimeout=60000`) — 20 files, 186 tests passed.
- `cd apps/api/tier/bff && bun --bun vitest run --config vitest.config.mts src/modules/runtime-app` — 5 files, 39
  tests passed.
- `cd apps/dashboard && bun --bun vitest run --config vitest.config.mts src/domains/runtime-app` — 1 file, 7 tests
  passed.
- Scoped `bun check --no-script`: `packages/contracts/runtime-app` 0 errors (31 files);
  `packages/contracts/runtime-protocol` 0 errors (45 files); `packages/runtime-sdk` 0 errors (50 files) after fixing two
  new `client.ts`/fake-agent type issues (duplicate `RuntimeLogHistoryCursor` export; literal log level union). Runtime
  tier `runtime-app` files have 0 owned source errors. Node-agent edits show only pre-existing ignored-dist `TS2307`
  missing-module cascades (`@deployer/effect-unix`, `@deployer/mesh-client`) shared across G01/G02 files.
- Prettier was run only on touched files.

## Blockers / primary follow-ups

- Primary applies the schema barrel exports + table ownership entries (snippet 1/2) together; otherwise
  `table-ownership.spec.ts` fails after the barrel export because the four new tables are unclaimed.
- Primary regenerates the BFF OpenAPI snapshot (`bun --bun scripts/generate-openapi.ts`) — enums in the BFF
  runtime-app policy contract changed; no BFF barrel/module edit needed.
- Local Postgres migrations are not applied in this worktree (per G01/G02 precedent); static migration + Drizzle
  metadata + runtime SQL assertions only. MinIO STS/issuer, Docker engine, external Vault/Infisical, platform-secret
  store and identity step-up are covered with injected fakes/provider seams; no live external service was exercised.
- Local type-check caveat matches G01/G02: new source-only schema exports resolve through ignored prebuilt `dist`
  artifacts until primary runs `bun install`/builds normal artifacts; targeted Vitest resolves source.
- `secrets.write` is in the scope catalogue for registry completeness but no procedure currently requires it (rotation
  uses `secrets.rotate`).

## Commit plan

None from workers/manager (per G-wave rules, primary integrates and commits). Suggested grouping:

1. **Schema** → `packages/schema/migrations/global/20261216003900_0278_runtime_app_audit_events/**`,
   `20261216004000_0279_runtime_app_storage_credential_leases/**`,
   `20261216004300_0282_runtime_app_secret_grants/**`,
   `packages/schema/src/global/runtime/runtime-app-{audit,storage-lease,secrets}.ts`,
   `runtime-app-services-migration.spec.ts`, barrel/ownership entries →
   `feat(runtime): add G03 audit, storage lease and secret grant tables`.
2. **Contracts / protocol / SDK** → `packages/contracts/runtime-app/**`,
   `packages/contracts/runtime-protocol/**`, `protocol/**`, `packages/runtime-sdk/**`,
   `docs/protocol/runtime-v1.md`, dashboard `src/domains/runtime-app/**` →
   `feat(runtime): add G03 storage, database and secrets contracts, protocol and SDK`.
3. **Runtime-tier domain routes** → `apps/api/tier/runtime/src/modules/runtime-app/**` →
   `feat(runtime): serve app storage, database and secret domain routes`.
4. **Node-agent runtime door** → `apps/api/tier/node-agent/src/**` →
   `feat(runtime): add G03 storage, database and secrets runtime door procedures`.
5. **Integration doc** → `docs/feature-wave/G03-integration.md` →
   `docs(runtime): record G03 integration follow-ups`.
