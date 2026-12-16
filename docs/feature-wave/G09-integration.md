# G09 integration — managed data, secrets, previews & observability

Bundle **G09** of the G-wave roadmap (`docs/feature-wave/G00-roadmap.md`): preview protection + policy
enforcement; secrets/rotation completion; managed DB engine parity + branching; managed data protection + DB
operations; observability/alerting completion.

Worktree `/Users/mathis/.local/share/opencode/worktree/gwave`, branch `gwave`. No manager or worker committed or
pushed. Shared files were not edited; exact snippets for the primary are below. G02/G10/G07 owned paths were not
edited by G09 (only additive hooks in clean files listed per feature).

## Slots and tables claimed

- **0308** `packages/schema/migrations/global/20261216010800_0308_preview_protection_bindings/migration.sql`
    - `preview_access_states`: adds nullable `auth_provider_ref`, `middleware_ref`, `router_ref`.
    - `preview_secret_bindings`: adds `classification text DEFAULT 'secret' NOT NULL` check
      `('secret','non-secret','sealed')`, `inherit_from_baseline boolean DEFAULT false NOT NULL`.
    - new `preview_protection_bindings` (service/project FK cascade, mode `sign-in|token`, `auth_provider_ref`,
      `middleware_definition_id` FK `middleware_definitions` SET NULL, `middleware_name`, `router_name`,
      `token_hash`, `token_status active|revoked`, `enabled`, unique `(service_id, mode)`, project/service index).
    - **Timestamp note:** G08 concurrently added `20261216010800_0307_access_governance_completion` with the same
      timestamp prefix. Directory-name sort still places `0307` before `0308`; `global-migrations.spec.ts` passes
      because names are unique. Rename to a distinct timestamp only if the primary wants strict timestamp uniqueness.
- **0309** `packages/schema/migrations/global/20261216010900_0309_platform_secrets/migration.sql`
    - new `platform_secrets` (org/project/environment scope, unique scope+key partial expression index, kind
      `string|secret|file`, key/scope/version checks, audit metadata, row_version).
    - new `platform_secret_versions` (sealed `value_ciphertext` via `encryptedText` codec, per-kind size checks,
      unique `(secret_id, version)`, `platform_secret_versions_no_update` immutability trigger).
    - new `platform_secret_audit_events` (create/update/rotate/reveal/delete ledger, no value).
    - `webhook_subscriptions`: adds nullable `project_id`, `environment_id`, sealed `previous_secret`,
      `previous_secret_expires_at`, scope coherence check, `webhook_subscriptions_scope_idx`.
- **0310** `packages/schema/migrations/global/20261216011000_0310_database_engine_parity_backup_destination/migration.sql`
    - `database_branches.engine` + check (`postgres|mysql|mariadb|mongodb|redis`).
    - new `database_backup_destination_states` (`database_id` unique FK cascade, `local_configured`, `local_root`,
      `reason`, `checked_at`).
- **0311** `packages/schema/migrations/global/20261216011100_0311_database_pitr_ha_operations_volume_schedules/migration.sql`
    - `database_operation_kind` gains `drill`, `import`; `database_operations` adds `state`, `lease_owner`,
      `lease_expires_at`, `heartbeat_at`, `interrupted_at`, active-drill partial unique index, lease index.
    - `database_restore_points` adds `recovered_volume`, `previous_volume`, `timeline`, `system_identifier`,
      `rolled_back_at`, `rollback_of_restore_point_id`, `rollback_requested_by`, history index.
    - new `service_volume_backup_schedules` (unique service/volume, retention check, due index) and
      `service_volume_backup_runs` ledger.
- **0312** `packages/schema/migrations/global/20261216011200_0312_observability_alerting_completion/migration.sql`
    - log search: guarded `pg_trgm`, generated `runtime_logs.message_tsv` (`to_tsvector('simple', message) STORED`),
      GIN `runtime_logs_message_tsv_gin_idx`, guarded trigram GIN `runtime_logs_message_trgm_idx`, cursor index.
    - metric history: `service_metric_samples` + `service_metric_rollups` (unique series/bucket, scope indexes,
      retention `expires_at`, checks).
    - alerts: `alert_rule_subjects` + backfill (legacy `platform.alert.*` → `platform_alert` with parsed code);
      widen `alert_rules.condition_kind` / `alert_rule_conditions.kind` / `alert_rule_matches.source` checks with
      `database`,`node`; singleton `alert_evaluator_credential_status` seeded `notChecked` for
      `OBSERVABILITY_BACKGROUND_API_KEY`; `alert_digest_retries` (queue FK cascade, attempts/max/status/backoff/
      dead-letter/delivered, unique queue row, due/channel-event indexes).
- Ownership entries needed (primary applies — NOT edited by G09):
    - fleet: `preview_protection_bindings: 'fleet'`
    - runtime: `platform_secrets`, `platform_secret_versions`, `platform_secret_audit_events`,
      `database_backup_destination_states`, `service_volume_backup_schedules`, `service_volume_backup_runs`,
      `service_metric_samples`, `service_metric_rollups` → `'runtime'`
    - bff: `alert_rule_subjects`, `alert_evaluator_credential_status`, `alert_digest_retries` → `'bff'`
    - shared readers: `platform_secrets`/`platform_secret_versions`/`platform_secret_audit_events` (runtime writer,
      bff reader? BFF forwards via runtime contract only — no shared reader needed),
      `preview_protection_bindings` (fleet writer, runtime reader? runtime does not read it — fleet + dashboard via
      fleet), `service_metric_samples`/`service_metric_rollups` (runtime writer; BFF reads through runtime contract,
      no shared reader needed), `alert_rule_subjects`/`alert_evaluator_credential_status`/`alert_digest_retries` (bff
      writer only). Existing `metric_samples`/`metric_rollups` shared reader `runtime` is required for metric
      history collection (see G02 snippet; already added by G02).

## Shared-file integration snippets (NOT applied — primary-owned)

### 1. Schema barrels / service barrels / ownership

`packages/schema/src/global/runtime/index.ts` add:

```ts
export * from './platform-secret'
export * from './volume-backup'
export * from './alert-evaluator'
export * from './metric-sample'
export * from './log-search'
```

`packages/schema/src/global/platform/index.ts` already wildcard-exports `preview-environment` (its new
`previewProtectionBindings` symbol is picked up automatically).

`packages/schema/src/service/runtime/index.ts` add:

```ts
export {
    platformSecretAuditEvents,
    platformSecretVersions,
    platformSecrets,
} from '../../global/runtime/platform-secret'
export {
    serviceVolumeBackupRuns,
    serviceVolumeBackupSchedules,
} from '../../global/runtime/volume-backup'
export { databaseBackupDestinationStates } from '../../global/runtime/managed-database'
export {
    serviceMetricRollups,
    serviceMetricSamples,
} from '../../global/runtime/metric-sample'
```

`packages/schema/src/service/fleet/index.ts` add beside the other `preview-environment` exports:

```ts
export { previewProtectionBindings } from '../../global/platform/preview-environment'
```

`packages/schema/src/ownership/table-ownership.ts` inside `TABLE_OWNERSHIP` add:

```ts
    preview_protection_bindings: 'fleet',
    platform_secrets: 'runtime',
    platform_secret_versions: 'runtime',
    platform_secret_audit_events: 'runtime',
    database_backup_destination_states: 'runtime',
    service_volume_backup_schedules: 'runtime',
    service_volume_backup_runs: 'runtime',
    service_metric_samples: 'runtime',
    service_metric_rollups: 'runtime',
    alert_rule_subjects: 'bff',
    alert_evaluator_credential_status: 'bff',
    alert_digest_retries: 'bff',
```

Existing `alert_rules` ownership is `identity` in the registry (legacy); G09's 0312 migration only widens CHECK
constraints on platform tables (`alert_rules`, `alert_rule_conditions`, `alert_rule_matches`) and does not edit
`packages/schema/src/global/platform/notifications.ts` or `alert-evaluator.ts`. Sync Drizzle platform TS types if
desired (optional; runtime code reads via new `runtime/alert-evaluator.ts` tables and SQL).

`packages/schema/package.json`: add explicit subpath entries only if the build needs every runtime file named
(the `./*` wildcard already resolves `@deployer/schema/global/runtime/{platform-secret,volume-backup,alert-evaluator,
metric-sample,log-search}` like other runtime files):

```json
        "./global/runtime/platform-secret": {
            "types": "./dist/types/global/runtime/platform-secret.d.ts",
            "import": "./dist/esm/global/runtime/platform-secret.mjs",
            "require": "./dist/cjs/global/runtime/platform-secret.js"
        },
        "./global/runtime/volume-backup": {
            "types": "./dist/types/global/runtime/volume-backup.d.ts",
            "import": "./dist/esm/global/runtime/volume-backup.mjs",
            "require": "./dist/cjs/global/runtime/volume-backup.js"
        },
        "./global/runtime/alert-evaluator": {
            "types": "./dist/types/global/runtime/alert-evaluator.d.ts",
            "import": "./dist/esm/global/runtime/alert-evaluator.mjs",
            "require": "./dist/cjs/global/runtime/alert-evaluator.js"
        },
        "./global/runtime/metric-sample": {
            "types": "./dist/types/global/runtime/metric-sample.d.ts",
            "import": "./dist/esm/global/runtime/metric-sample.mjs",
            "require": "./dist/cjs/global/runtime/metric-sample.js"
        },
        "./global/runtime/log-search": {
            "types": "./dist/types/global/runtime/log-search.d.ts",
            "import": "./dist/esm/global/runtime/log-search.mjs",
            "require": "./dist/cjs/global/runtime/log-search.js"
        }
```

### 2. Fleet preview protection controller + contract barrel

`apps/api/tier/fleet/src/modules/git-providers/previews/previews.module.ts` (untouched; `PreviewBindingService`
provider is already registered there):

```ts
import { PreviewProtectionController } from '@/modules/previews/preview-protection.controller'
// controllers:
controllers: [PreviewsController, GitProviderWebhooksController, PreviewProtectionController],
```

`apps/api/tier/fleet/src/authz-declarations.spec.ts` (untouched; add controller to gitProviders merge):

```ts
import { PreviewProtectionController } from './modules/previews/preview-protection.controller'
auditController(new PreviewProtectionController(), 'gitProviders'),
```

`packages/contracts/fleet/modules/previews/index.ts` (optional re-export; direct import from
`@deployer/fleet-contracts/modules/previews/protection` resolves through the package `./*` wildcard already):

```ts
export {
    listPreviewProtectionBindingsContract,
    previewProtectionBindingModeSchema,
    previewProtectionBindingSchema,
    previewProtectionBindingsContract,
    previewProtectionBindingsOutputSchema,
    previewProtectionTokenStatusSchema,
    removePreviewProtectionBindingContract,
    removePreviewProtectionBindingInputSchema,
    upsertPreviewProtectionBindingContract,
    upsertPreviewProtectionBindingInputSchema,
} from './protection'
export type {
    PreviewProtectionBinding,
    UpsertPreviewProtectionBindingInput,
} from './protection'
```

Shared `apps/api/shared/src/core/modules/domain/services/domain-routing/domain-routing.service.ts` (NOT edited):
optional middleware attachment option for `addPreviewRoute` (the G09 provisioning hook already attaches
middleware directly to `traefik_domain_routes.middleware` via `bindPreviewProtectionRoute`, so this is optional
for the new canonical ingress compiler path):

```ts
// addPreviewRoute signature/options:
addPreviewRoute(serviceId: string, host: string, options?: { sslEnabled?: boolean; middlewares?: readonly string[] })
// upsert existing route:
middleware: [...existingMiddleware, ...(options?.middlewares ?? [])]
// create route:
middleware: options?.middlewares ?? []
```

Canonical Traefik compiler snippet for preview routes derived from `preview_environments` (if primary wires the
new ingress lane compiler to preview protection; legacy route persistence + provisioning hook already enforce):
`platform-routes-source.service.ts` route schema accepts `middlewares?: string[]`; `previewRoutes()` selects active
`preview_access_states` + `preview_protection_bindings` for the service and emits `middlewares: [middlewareRef]`;
`traefik-ingress-config.service.ts` renders each named `middleware_definitions` row into `middlewares[name]`.

### 3. Runtime database module — reaper wiring

`apps/api/tier/runtime/src/modules/database/database.module.ts` (untouched):

```ts
import {
    DatabaseOperationReaper,
    DatabaseOperationReaperScheduler,
} from './services/operation-reaper/database-operation-reaper.service'
// providers:
{ provide: DatabaseOperationReaper, useClass: DatabaseOperationReaper.live },
{ provide: DatabaseOperationReaperScheduler, useValue: DatabaseOperationReaperScheduler.live },
serviceLifecycle(DatabaseOperationReaperScheduler),
```

### 4. Runtime deployment module — volume backup schedule wiring

`apps/api/tier/runtime/src/modules/deployment/deployment.module.ts` (untouched):

```ts
import { ServiceVolumeBackupScheduleStore } from './services/volume-backup/volume-backup-schedule.store'
import {
    VolumeBackupScheduleService,
    VolumeBackupScheduleScheduler,
} from './services/volume-backup/volume-backup-schedule.service'
// providers:
{ provide: ServiceVolumeBackupScheduleStore, useValue: ServiceVolumeBackupScheduleStore.live },
{ provide: VolumeBackupScheduleService, useValue: VolumeBackupScheduleService.live },
{ provide: VolumeBackupScheduleScheduler, useValue: VolumeBackupScheduleScheduler.live },
serviceLifecycle(VolumeBackupScheduleScheduler),
```

`apps/api/tier/runtime/src/modules/deployment/services/preview-run/preview-run.database.ts` (NOT edited by G09;
still has cwd fallback) — update `backupRoot()` to require `DATABASE_BACKUP_DIR`:

```ts
import { requireDatabaseBackupRoot } from '../../../database/services/database-backup.service'
import { DatabaseBackupDestinationNotConfigured } from '../../../database/backup/backup-destination.error'

function backupRoot(): string {
    return requireDatabaseBackupRoot()
}
// or inside Effect.try: try: () => requireDatabaseBackupRoot(), catch: (cause) =>
//   new RuntimeInvalid({ reason: cause instanceof DatabaseBackupDestinationNotConfigured ? cause.reason : describe(cause) })
```

### 5. Runtime observability — metric history + log search controllers

`packages/contracts/runtime/modules/observability/index.ts` (held by G10; add only these imports/router entries):

```ts
import { logSearchContract } from './log-search'
import { serviceMetricHistoryContract } from './metrics-history'

export const observabilityContract = oc
    .meta(openapi({ tags: ['Observability'] }))
    .router({
        scrape: observabilityScrapeContract,
        logs: observabilityLogsContract,
        metricHistory: serviceMetricHistoryContract,
        logSearch: logSearchContract,
    })
```

`apps/api/tier/runtime/src/modules/observability/observability.module.ts` (untouched; G02/G10 modified existing
collector/provider entries — preserve those):

```ts
import { LogSearchController } from './log-search/log-search.controller'
import { LogSearchRepository } from './log-search/log-search.repository'
import { LogSearchService } from './log-search/log-search.service'
import { MetricHistoryController } from './metrics-history/metric-history.controller'
import { MetricHistoryRepository } from './metrics-history/metric-history.repository'
import { MetricHistoryService } from './metrics-history/metric-history.service'
// controllers:
controllers: [ObservabilityController, MetricHistoryController, LogSearchController],
// providers:
{
    provide: MetricHistoryService,
    useFactory: (database: GlobalDatabaseServiceShape) =>
        new MetricHistoryService.live(new MetricHistoryRepository(database)),
    inject: [GlobalDatabaseService],
},
{
    provide: LogSearchService,
    useFactory: (database: GlobalDatabaseServiceShape) =>
        new LogSearchService.live(new LogSearchRepository(database)),
    inject: [GlobalDatabaseService],
},
```

### 6. BFF alerts — optional digest retry service provider

`apps/api/tier/bff/src/modules/alerts/alerts.module.ts` (NO edit strictly required: evaluator ticks call
`flushAlertDigestRetries` directly; the standalone service is exported for manual/operator ticks):

```ts
import { AlertDigestRetryService } from './services/alert-digest-retry.service'
providers: [
    // existing ...
    { provide: AlertDigestRetryService, useFactory: () => new AlertDigestRetryService.live() },
],
```

### 7. Dashboard preview policy catalogue entries

`apps/dashboard/src/domains/tree/core/catalog.ts` is shared (not edited). Add so the group-settings editor can
persist the two new canonical policy keys (the dashboard derives/renders inheritance and per-binding
classification/inheritance today; the policy is persisted by `resolvePreviewPolicy`/`previewPolicyProblems` when
present in group settings, and cluster/query display uses derived defaults):

```ts
{
    key: 'previews.secretInheritance',
    section: 'previews',
    label: 'Secret inheritance',
    hint: 'Explicit baseline secret inheritance rule as JSON (`{ mode: "none" | "all" | "allow-list", allowKeys: string[] }`).',
    type: 'string',
    mode: 'default',
},
{
    key: 'previews.secretClassification',
    section: 'previews',
    label: 'Secret classification',
    hint: 'Per-key secret/non-secret/sealed classification as JSON (`{ KEY: "secret" | "non-secret" | "sealed" }`).',
    type: 'string',
    mode: 'default',
},
```

### 8. Generated / shared artifacts (primary)

- Regenerate BFF OpenAPI snapshot (`bun --bun scripts/generate-openapi.ts`) for new procedures:
    - previews: `previews.protectionBindings` list/upsert/remove (`/previews/bindings/protection…`);
    - runtime secrets: `secretsProviders.platformSecrets.*` and BFF `/secrets-providers/platform-secrets/*`;
    - runtime database: `database.pitrRestoreHistory`, `database.pitrRollback`, `database.haUpdate`,
      `database.volumeBackupSchedule{List,Create,Update,Delete,Run,Runs}`;
    - BFF service-observability: `serviceObservability.metricsHistory`, `serviceObservability.traceQuery`;
    - BFF alerts: `AlertRuleDryRunRefused` error schema, evaluator credential status, subject kind.
- Dashboard literal allowlist (`apps/dashboard/src/i18n/messages/literal-allowlist.ts`): new `.ts` copy modules
  (`domains/secrets`, `domains/metrics`, `domains/previews/copy.ts`, `domains/previews/core/protection-bindings.ts`,
  `domains/databases/copy.ts`, `domains/alerts/copy.ts`, `domains/webhooks/model.ts`) and changed TSX
  (`settings/secrets/page.tsx`, `settings/webhooks/page.tsx`, `settings/webhooks/_components/webhook-sheet.tsx`,
  `settings/alerts/_components/rules/{rule-panel,rule-sheet}.tsx`,
  `databases/[databaseId]/_components/tabs/{backups,ha,pitr}-tab.tsx`, `backups/page.tsx`, `metrics/page.tsx`,
  `domains/previews/components/{policy-editor,trigger-editor,condition-builder,preview-access-panel,preview-bindings-panels,protection-bindings-panel}.tsx`,
  `domains/backups/components/volume-backup-schedules-panel.tsx`, `domains/secrets/components/platform-secrets-panel.tsx`).
  Some old false-claim literals removed from `ha-tab`/`backups-tab`/`pitr-tab` may leave stale allowlist entries;
  regenerate and review diff.
- `packages/contracts/runtime/modules/observability/index.ts` contract additions require protocol drift checks
  only if these runtime procedures are exposed to the runtime app registry (they are operator/BFF-read surfaces,
  not node-agent runtime-app procedures: `observabilityContract` is a runtime service-contract; no protocol
  registry update required unless primary wants them in runtime-app protocol).
- Rebuild `@deployer/schema`, `@deployer/runtime-contracts`, `@deployer/bff-contracts`, `@deployer/fleet-contracts`
  declarations before final type-check (source-only Vitest aliases pass today; stale dist causes TS2307s).

## What is real

### 1. Preview protection & policy enforcement

- Persisted protection binding table + fleet adapter (`apps/api/tier/fleet/src/modules/previews/preview-protection.adapter.ts`,
  `preview-protection.service.ts`, `preview-binding.service.ts`, `preview-protection.controller.ts`):
  `PreviewProtectionService.evaluate` now resolves a persisted binding (auth provider ref + Traefik middleware
  definition scoped to the service + router) for `sign-in`/`token`; validates middleware kind/scope/provider
  ref/token hash; attaches the middleware to the real `traefik_domain_routes.middleware` row and upserts
  `preview_access_states` (`active`/`pending`/`refused`, `enforced`, refs). A valid binding before route
  provisioning is `pending`/not enforced — never fake active. Missing/disabled/wrong-provider/missing-middleware/
  cross-tenant bindings refuse (`status='refused'`, `enforced=false`) with typed reasons naming auth-provider and
  Traefik dependencies; admission refuses before deploy. Token mode stores only SHA-256 hash; views expose
  `tokenConfigured`/`tokenStatus`, never token/hash. `none` stays open.
- Provisioning hook (`preview-provisioning.service.ts` clean file) attaches middleware after route creation and flips
  access state to active/enforced via `bindPreviewProtectionRoute`.
- Protection binding CRUD: fleet `PreviewBindingService.{list,upsert,remove}ProtectionBinding` +
  `previewProtectionBindingsContract` (`packages/contracts/fleet/modules/previews/protection.ts`) +
  `preview-protection.controller.ts`; BFF re-exports/mounts under `previews.protectionBindings`/`upsertProtectionBinding`/
  `removeProtectionBinding` (`/previews/bindings/protection*`) with spec forwarding; dashboard
  `ProtectionBindingsPanel` (list, sign-in/token form, token status, remove) mounted in `PreviewBindingsPanels`
  with honest copy (binding references auth provider + Traefik middleware; token hashed only).
- Trigger/policy extension (`packages/contracts/runtime/modules/deployment/previews.ts`): `PreviewTriggerInput`
  gains `title`, `author`, `team`/`teams`, `labels`, `paths`, `comments` with matching semantics (`is`/`is_not`/`in`/
  `glob`/`regex`/`contains`/`exists`, list ANY / `is_not` NONE); malformed rules still refuse
  `preview_policy_triggers_invalid`. Explicit secret inheritance/classification (`previewSecretInheritanceSchema`,
  `previewSecretClassificationSchema`, policy fields `secretInheritance`, `secretClassification`) resolved by
  `resolvePreviewPolicy`/`previewPolicyProblems` with legacy `previews.secrets` compatibility and validation.
- Runtime secret overlay (`preview-environment.policy.ts`, `secret-environment.ts`, `secret-reference-resolution.ts`):
  with explicit classification, baseline keys inherit only when allowed by inheritance (`all`/`allow-list`) or
  classified `non-secret`; unclassified baseline keys are treated as secrets and withheld; preview overrides/bindings
  win; sealed refs preserved verbatim; fork previews carry no platform values; never leaks values (metadata only).
- Fleet `PreviewBindingService` persists/validates `classification`/`inheritFromBaseline`; views expose metadata
  and `hasValue`, never values; `platform-secret` binding source remains refused naming the missing PlatformSecret
  store dependency (although the F2 named-secret store now exists, wiring preview bindings to it is left as
  explicit refusal — no fake).
- Dashboard preview UI: trigger/condition editors support the new fields, policy editor displays derived secret
  inheritance guidance, access panel shows persisted binding refs/middleware/router and pending state; bindings panel
  edits classification/inherit-from-baseline; protection bindings panel added.

### 2. Secrets & rotation completion

- **PlatformSecret store** (`packages/schema/src/global/runtime/platform-secret.ts` + migration 0309; runtime
  `secrets-providers/platform-secret.{model,store,service}.ts`): tenant/project/environment-scoped named secrets,
  kinds `string|secret|file` with bounded UTF-8 byte sizes, immutable sealed versions via `encryptedText` codec
  (DB trigger blocks version update), current-version pointer, audit ledger (create/update/rotate/reveal/delete;
  actor/version, never value). `PlatformSecretService` resolves active org via ALS tenant context, scopes
  project/environment, refuses duplicate scope+key, environment without project, empty/oversized values, cross-tenant
  reads/mutations (`RuntimeNotFound`/`RuntimeInvalid`/`RuntimeConflict`); list/get/history views carry metadata only;
  guarded reveal returns value once; BFF mirrors under `secretsProviders.platformSecrets.*` with platform-role gate
  and reveal critical step-up; dashboard `PlatformSecretsPanel` on Settings → Secrets (create/list/rotate/history/
  guarded one-shot reveal/delete; no plaintext in list).
- **External provider write/rotate adapters** (`vault.client.ts`, `infisical.client.ts`, `provider-http.ts`):
  real Vault KV v2 POST `/v1/<mount>/data/<path>` + GET metadata; real Infisical raw secret PATCH
  `/api/v3/secrets/raw/{key}` with 404 create fallback; transport supports PATCH. `ProviderCredentialRotationTarget`
  writes through configured provider via `SecretsProviderStore` and records version metadata only (never value);
  unknown provider/ref → `unsupported` naming provider + manual console path; missing/disabled/invalid provider or
  write failure → `failed` naming `vault`/`infisical` write dependency + manual path. No fake success.
- **Redis managed-DB rotation**: `ManagedDatabaseRotationTarget` supports `redis` with
  `redis-cli --no-auth-warning -a '<old>' CONFIG SET requirepass '<new>'` (no password in errors), old password read
  from sealed column; unsupported engines → `unsupported` naming engine; missing task/exec failure/store failure →
  `failed` with rollback attempt; tests cover success/failure/refusal/rollback.
- **Scoped webhooks + rotation overlap grace**: `webhook_subscriptions` gains `project_id`/`environment_id`,
  sealed `previous_secret`, `previous_secret_expires_at` (Drizzle + migration 0309); runtime contracts accept scope
  and `graceSeconds` on rotate (`0..604800`); service/validation refuses environment without project; event
  dispatcher extracts project/environment scope (`webhookEventScope`/`webhookSubscriptionMatchesScope`) and never
  delivers scoped subscriptions to missing/mismatched scope (no cross-tenant leak); rotate persists previous secret
  until grace expiry, sender emits `X-Deployer-Signature-Previous` only while grace active, receiver verification
  helper accepts previous signature only before expiry; views never return secrets; dashboard model/list/sheet show
  scope + grace state and rotate dialog sends `graceSeconds`.
- Onboarding/credential for rotation UI: dashboard secret-rotation copy/model reflects provider/Redis capability
  changes and honest unsupported refusals (secret rotation UI remains platform-operator gated).
- Audit: platform secret writes local audit ledger; BFF reveal requires critical step-up; no secret values in any
  read/model/log/error.

### 3. Managed DB engine parity & branching

- Engine capability matrix (`apps/api/tier/runtime/src/modules/database/engine-capabilities/engine-capabilities.rules.ts`):
  explicit per-engine support for backup/restore/drill/import/HA/PITR/branch/branchLive/branchBackup/branchPitr;
  typed refusals (`engine_unsupported`, `restore_unsupported`, `branch_source_unsupported`) naming engine +
  capability. Postgres supports all; MySQL/MariaDB/MongoDB backup/drill/import/branch live+backup implemented with
  real dump/restore/create/verify/drop commands; Redis refused for restore/drill/import/branch honestly naming
  engine; HA/PITR/rollback Postgres only with typed refusals for other engines (no fake).
- Managed database services/rules/controllers enforce capability checks across backup, restore, drill, import,
  lifecycle, branch creation/services (new `database_branches.engine` persisted; branch rules support
  postgres/mysql/mariadb/mongodb live & backup modes with real database create/dump/restore/verify/drop commands;
  PITR branch refused with typed reason); runtime contracts gain capability/engine fields where needed; BFF/dashboard
  database tabs/models (branch engine column/details, capability-aware controls/refusals) updated.
- Tests: capability matrix spec, branch rules/service spec, import/drill/backup specs, lifecycle specs, BFF
  databases service spec, dashboard branch/backup model specs.

### 4. Managed data protection & DB operations

- **Local backup durability**: `databaseBackupRoot()` replaced by `requireDatabaseBackupRoot()` which throws
  `DatabaseBackupDestinationNotConfigured` (`code: 'backup_destination_not_configured'`, reason names
  `DATABASE_BACKUP_DIR` + manual copy/restore path) when unset; no `storage/backups` fallback in owned runtime/UI.
  `database_backup_destination_states` persists last observed destination config/status per database; API
  `backupDestinationStatus` reports local configured path honestly; dashboard backups tab displays configured/
  unconfigured/not-checked state, never claims writable-layer/durability. `preview-run.database.ts` fallback left
  for primary snippet (section 4 above).
- **PITR history/rollback**: `database_restore_points` extended with recovered/previous volume, timeline/system
  identifier, rollback metadata; `PitrService.restoreHistory` + confirmed `rollback` (keeps previous volume, marks
  rolled-back, cross-database restore point refused typed); runtime contracts/controllers/BFF/dashboard PITR tab
  history + rollback controls with confirmation.
- **HA update**: runtime `HaService.update` flips `autoFailover` and resizes `standbyCount` with real converge/
  replica reconcile, persists update event, typed refusals (`engine_unsupported`/invalid/empty/conflict); contracts
  runtime/BFF `haUpdate`; BFF/controller forwarding with access checks; dashboard HA tab policy form (auto-failover
  switch, standby count) with unavailable reason when unsupported.
- **Durable async ops**: `database_operations` gains `state`, lease owner/expiry/heartbeat/interrupted columns and
  active-drill partial unique index; `DatabaseOperationStore` atomic `insert` idempotency (returns existing row),
  `claim`/`heartbeat`/`releaseLease`/`acquireDrillLease`/`reapStale`; `DatabaseOperationReaper` marks stale
  operations interrupted and cleans deterministic import container/volume; `DatabaseBackupDrillService` uses DB
  lease (instead of only in-memory `inFlight` Set); `DatabaseImportJobs`/import service claim operation row;
  `DatabaseImportStore`/reaper close interrupted rows; tests reaper/idempotency/lease.
- **Scheduled service-volume backups**: `service_volume_backup_schedules`/`service_volume_backup_runs` persisted;
  `volume-backup-schedule.{store,service}.ts` create/update/delete/list/run/runs with cron validation, atomic
  `claimDue`, due sweep executing via `VolumeBackupService`, run ledger before/after effect (failed runs recorded and
  rethrown; missing volume refused); runtime contracts
  `packages/contracts/runtime/modules/database/volume-backup-schedules.ts` + controller endpoints; BFF forwards via
  databases contract; dashboard `VolumeBackupSchedulesPanel` on backups page.
- Tests: backup durability/unset refusal, PITR history/rollback, HA update, operation reaper/idempotency,
  volume schedule, contract/UI specs, negative/cross-tenant/authz.

### 5. Observability & alerting completion

- **Per-service metric history/rollup**: new tables `service_metric_samples`/`service_metric_rollups` + dedicated
  runtime files `modules/observability/metrics-history/**`; collector copies real attached `metric_samples` (never
  fabricates zero/service rows), recomputes rollups idempotently with replace-on-conflict, prunes retention; read
  API returns `status: 'available'|'no_data'`, source rollup/raw, weighted averages; tenant/project-role authz
  (`authorizeMetricHistoryRequest`, cross-tenant refused); new runtime contract
  `packages/contracts/runtime/modules/observability/metrics-history.ts`; BFF
  `serviceObservability.metricsHistory` (`GET /services/:serviceId/metrics/history`) with tenancy gate and honest
  `not_checked` on failed/refused runtime read (never zeros); dashboard metrics panel/model.
- **Log search scaling index**: migration 0312 adds generated `message_tsv`, FTS GIN, guarded pg_trgm GIN, cursor
  index; new runtime files `modules/observability/log-search/**` use strict query validation (typed
  `LogSearchQueryInvalidError` for empty/control chars/unclosed quote), parameterized FTS + escaped ILIKE fallback
  (`websearch_to_tsquery` bound param, `ESCAPE '\\'`), org/service/environment/level/stream/time/cursor filters,
  scope authz; runtime contract `observability/log-search.ts`; tests include SQL-shape/escaping/scope.
- **Trace explorer unconfigured typed state**: BFF `serviceObservability.traceQuery`
  (`GET /services/:serviceId/traces`) + `service-trace-query.ts`: absent/blank `OBSERVABILITY_TRACE_QUERY_URL` →
  `{status:'unconfigured', dependency, manualPath}` (never fabricated spans); configured → bounded Tempo
  `/api/search` fetch (5 s timeout) returning parsed real summaries or typed `unavailable`; tenancy gate first;
  dashboard trace result model/panel shows unconfigured/unavailable/ok distinctly.
- **Credential status**: `alert_evaluator_credential_status` singleton records `OBSERVABILITY_BACKGROUND_API_KEY`
  presence; absent/blank → `notChecked`/`checked:false` with manual path `scripts/provision-observability-key.ts`
  added to evaluator `notChecked`/`platformNotChecked`; present → `configured`; persisted each tick; never healthy
  when missing; dashboard alerts model/copy reflects.
- **Alert rule subject/kind extension + legacy `platform.alert.*`**: new `alert_rule_subjects` table + backfill
  (legacy `platform.alert.*` → `platform_alert` subject with parsed code; labels compatibility); contracts/service/
  repository validate subject kind `service|service_environment|project|platform|platform_alert` (platform_alert
  requires platform.alert metric); condition kinds extend to `database`/`node` (evaluated as typed `notChecked` until
  adapters exist; CHECKs widened by 0312); dashboard alerts model/copy shows subject kind + legacy option.
- **Event dry-run typed refusal**: `AlertRuleDryRunRefusedError` (`reason: 'event_rule_not_dry_runnable'`, manual
  path) for saved/stored-conditions/draft/legacy event rules; contract error schema `alertRuleDryRunRefusedErrorSchema`
  included in `alertRuleDryRunContract.errors`; no test-run row persisted on refusal; dashboard `dryRunRefusalOf`
  renders refusal alert instead of generic error.
- **Digest retry cap/backoff persisted**: `alert_digest_retries` table + `AlertDigestRetryService` (max attempts 5,
  exponential backoff 5m→cap 60m, dead-letter terminal, deterministic event id preventing duplicate sends, atomic
  due flush); evaluator tick flushes due retries; tests retry/backoff/cap/dead-letter/no-duplicate.
- **Disable auto-resolve with audit**: disabling a rule in `AlertRulesService` calls
  `AlertEvaluatorRepository.resolveOpenIncidentsForRule` (open metric-rule incidents only, never platform alerts),
  writes audit `alert.rule.disabled.incidents_resolved` with actor/rule/resolved count, idempotent; unrelated
  incidents untouched; tests.
- Tests: runtime metric history/log-search specs, BFF alerts/service-observability G09 specs, contracts alerts spec,
  dashboard alerts/metrics model specs.

## Typed refusals / external dependencies

- **Preview protection**: persisted `status='refused'`, `enforced=false`; admission refuses; reasons/codes name
  auth-provider + Traefik dependency (`binding_missing`, `binding_disabled`, `binding_cross_tenant`,
  `auth_provider_missing`, `token_hash_missing`, `token_revoked`, `middleware_missing`, `middleware_disabled`,
  `middleware_unknown_kind`, `middleware_wrong_provider`, `middleware_invalid`, `middleware_unrenderable`,
  `middleware_name_mismatch`, `middleware_scope_mismatch`, `traefik_route_config_missing`,
  `traefik_preview_route_missing`). Valid binding before route provisioning = `pending` (not enforced). No token/hash
  in views/errors.
- **Preview secrets**: `platform-secret` binding source still refused naming PlatformSecret store dependency;
  unclassified baseline secrets withheld; fork previews never inherit; classification metadata never carries values.
- **PlatformSecret**: duplicate scope+key `RuntimeConflict`, invalid scope/value/key `RuntimeInvalid`, cross-tenant
  `RuntimeNotFound`; reveal admin-only + BFF critical step-up; no value in list/view/history/audit.
- **Provider rotation**: unknown provider/bad ref → `unsupported` naming provider + manual console path;
  unconfigured/disabled/invalid provider or HTTP write failure → `failed` naming `vault`/`infisical` write
  dependency + manual path; version metadata only. Redis rotation refuses unsupported engines naming engine; missing
  task/exec/store failure `failed` with rollback; no password in errors.
- **Webhooks**: env scope without project → `RuntimeInvalid`; scoped subscription never matches missing/different
  event scope; previous signature emitted/accepted only while persisted grace active; secrets never returned.
- **Managed DB engines**: `engine_unsupported`/`restore_unsupported`/`branch_source_unsupported` naming engine +
  capability (Redis restore/drill/import/branch; non-Postgres PITR/HA/rollback; unsupported branch source/mode).
- **Local backup dir**: `DATABASE_BACKUP_DIR` unset → `DatabaseBackupDestinationNotConfigured` code
  `backup_destination_not_configured` naming `DATABASE_BACKUP_DIR` + manual copy/restore path; no cwd/writable-layer
  fallback claim.
- **PITR rollback**: cross-database restore point / missing rollback point / unsupported engine typed refusals;
  confirm required.
- **Ops reaper/idempotency**: stale leases reaped to interrupted with deterministic cleanup; duplicate idempotency key
  returns existing op; failed volume backup records failed run and rethrows typed refusal.
- **Trace**: `OBSERVABILITY_TRACE_QUERY_URL` absent/blank → `status:'unconfigured'` with dependency + manual path;
  upstream/network malformed URL → `status:'unavailable'`; no fake spans. Tenancy gate before query.
- **Alert credential**: `OBSERVABILITY_BACKGROUND_API_KEY` missing → `notChecked` + manual path; never healthy.
- **Dry-run**: event rules → `AlertRuleDryRunRefused` (`event_rule_not_dry_runnable` + manual path), no fabricated
  preview or persisted test run.
- **Metric history**: empty range → `no_data` with empty buckets; failed BFF runtime read → `not_checked`; no zeros.
- **Log search**: malformed query → typed `LogSearchQueryInvalid`; empty result honest empty page.

## Validation run

Targeted specs only; no `tsc`/build/install/whole-workspace lint.

- Schema: `cd packages/schema && bun --bun vitest run src/global-migrations.spec.ts src/global/platform/preview-environment.migration.spec.ts`
  → 2 files, 8 passed. Known failure: `table-ownership.spec.ts` unclaimed new tables from concurrent bundles
  (`access_review_reminder`, `cloud_account_validations`, `runtime_health_reports`, `runtime_usage_samples`,
  `sso_*` + G09's `database_backup_destination_states`, `preview_protection_bindings`) and
  `service-barrels.spec.ts` health barrel extra `runtime_health_reports` — primary applies snippets above.
- Preview protection: fleet specs (preview-policy, preview-protection, preview-protection-binding, preview-binding,
  preview-admission, preview-operator, preview-lifecycle, preview-provisioning) → 8 files, 100 passed; re-run
  protection/binding 2 files, 20 passed. Runtime preview-environment + secret-environment specs → 3 files, 44 passed.
  Dashboard previews core specs (previews, protection-bindings) → 2 files, 25 passed (combined run below).
- Secrets/webhooks/rotation: runtime 16 specs (platform-secret model/service, vault/infisical clients,
  secrets-provider service/module, rotation rules + provider/Redis targets + engine, webhooks rotation/dispatcher/
  sender/service/signing/rules) → 16 files, 138 passed. BFF secrets-providers/webhooks/secret-rotation specs → 5
  files, 28 passed. Dashboard secrets/webhooks/secret-rotation/secrets-providers model specs → 4 files, 45 passed
  (webhook UI follow-up model 19 passed).
- Managed DB F3/F4: runtime 17 specs (engine capabilities, backup/drill/import/lifecycle/PITR/HA/reaper/contracts/
  branch/schedule/volume-backup) → 17 files, 247 passed. BFF databases service spec → 11 passed. Dashboard
  databases/backups model specs → 4 files, 63 passed. Schema global-migrations → 4 passed.
- Observability/alerting F5: BFF alerts + service-observability → 14 files, 113 passed; runtime
  metrics-history + log-search → 2 files, 16 passed; dashboard alerts/metrics model → 2 files, 26 passed; contracts
  BFF alerts → 2 files, 8 passed; scoped `bun check --no-script` on schema (209 files) and new observability contract
  files → clean.
- Follow-up wiring: dashboard previews protection-bindings + previews core + webhooks model → 3 files, 44 passed
  (protection-bindings spec 6 passed); BFF previews service → 15 passed; dashboard webhooks model → 19 passed.
  Re-run after follow-ups: BFF alerts + service-observability → 14 files, 113 passed; fleet preview protection/
  binding specs → 2 files, 20 passed; schema global-migrations + preview-env migration → 2 files, 8 passed.
- Scoped `bun check --no-script` in runtime/BFF/dashboard/fleet/packages: only pre-existing stale workspace dist
  errors (new schema/contract exports not in built `dist`) and unrelated concurrent-bundle errors; no local
  type errors reported in G09-owned files after worker fixes. No `bun lint` run.

## Files changed grouped by feature

**Feature 1 preview protection & policy** — schema: `packages/schema/src/global/platform/preview-environment.ts`
(+ new `preview-environment.migration.spec.ts`), migration 0308. Contracts: `packages/contracts/runtime/modules/deployment/previews.ts`,
`packages/contracts/fleet/modules/previews/protection.ts` (new), `packages/contracts/fleet/modules/git-providers/{schema.ts,previews.ts}`,
`packages/contracts/bff/modules/previews/previews.ts`. Fleet: `apps/api/tier/fleet/src/modules/previews/{preview-protection.adapter.ts (new),preview-protection.controller.ts (new),preview-protection.service.ts,preview-binding.service.ts}` (+ specs), `.../providers/code/github/services/preview-provisioning/preview-provisioning.service.ts`. Runtime:
`apps/api/tier/runtime/src/modules/deployment/services/preview-environment/preview-environment.policy.ts`,
`.../secret-environment/{secret-environment.ts,secret-reference-resolution.ts}` (+ specs). BFF:
`apps/api/tier/bff/src/modules/previews/{services/previews.service.ts,controllers/previews.controller.ts}` (+ spec).
Dashboard: `apps/dashboard/src/domains/previews/{copy.ts,endpoints.ts,core/{types,defaults,from-tree,condition,settings,labels,resolve,previews.spec}.ts,core/protection-bindings.ts (new),core/protection-bindings.spec.ts (new),hooks/protection-bindings.ts (new),components/{policy-editor,trigger-editor,condition-builder,preview-access-panel,preview-bindings-panels,protection-bindings-panel.tsx (new)}}`.

**Feature 2 secrets/rotation/webhooks** — schema: `packages/schema/src/global/runtime/{platform-secret.ts (new),webhook.ts,secret-rotation.ts}`,
migration 0309. Contracts: `packages/contracts/runtime/modules/{secrets-providers.ts,webhooks.ts}`,
`packages/contracts/bff/modules/secrets/secrets-providers.ts`. Runtime:
`apps/api/tier/runtime/src/modules/secrets-providers/{platform-secret.{model,store,service}.ts (new),provider-http.ts,vault.client.ts,infisical.client.ts,secrets-provider.service.ts,secrets-providers.controller.ts}`,
`.../automation/rotation/{rotation.rules.ts,targets/{provider-credential-rotation.target.ts,managed-database-rotation.target.ts}}`,
`.../webhooks/{webhooks.types.ts,webhooks.repository.ts,webhooks.events.ts,webhooks.signing.ts,webhooks.sender.ts,webhooks.dispatcher.ts,webhooks.service.ts}`
(+ specs incl. new). BFF: `apps/api/tier/bff/src/modules/secrets-providers/{services,controllers}/secrets-providers.*`,
`.../webhooks/services/webhooks.service.spec.ts`. Dashboard: `apps/dashboard/src/domains/secrets/{endpoints.ts,hooks.ts,invalidations.ts,model.ts,model.spec.ts,components/platform-secrets-panel.tsx}`,
`apps/dashboard/src/domains/webhooks/{model.ts,model.spec.ts,hooks.ts}`, `apps/dashboard/src/domains/secret-rotation/{copy.ts,model.ts,model.spec.ts}`,
`apps/dashboard/src/app/(app)/settings/secrets/page.tsx`, `apps/dashboard/src/app/(app)/settings/webhooks/{page.tsx,_components/webhook-sheet.tsx}`.

**Feature 3/4 managed DB parity & data protection** — schema: `packages/schema/src/global/runtime/{managed-database.ts,database-branch.ts,database-operation.ts,volume-backup.ts (new)}`,
migrations 0310/0311. Contracts: `packages/contracts/runtime/modules/database/{backups.ts,branching.ts,ha.ts,index.ts,lifecycle.ts,pitr.ts,volume-backup-schedules.ts (new)}`,
`packages/contracts/bff/modules/databases/databases.ts`. Runtime: `apps/api/tier/runtime/src/modules/database/backup/backup-destination.error.ts (new)`,
`.../engine-capabilities/engine-capabilities.rules.ts (new + spec)`, `.../services/operation-reaper/database-operation-reaper.service.ts (new + spec)`,
`.../database/{controllers/{ha,pitr}.controller.ts,database-import/database-import.rules.ts,ha/ha.rules.ts,ha-unsupported.error.ts,managed-database-drill/managed-database-drill.rules.ts,pitr/pitr.rules.ts,repositories/{database-operation,managed-database,pitr}.repository.ts,services/{database-backup.service.ts,database-backup-drill/*,database-import/database-import.service.ts,ha/ha.service.ts,managed-database-lifecycle/*,pitr/pitr.service.ts}}`
(+ specs), `apps/api/tier/runtime/src/modules/deployment/database/{branch.rules.ts,repositories/database-branch.repository.ts,services/database-branch.service.ts}` (+ spec),
`.../deployment/services/volume-backup/{volume-backup-schedule.store.ts,volume-backup-schedule.service.ts}` (new + spec),
`.../deployment/controllers/volume-backup.controller.ts`. BFF: `apps/api/tier/bff/src/modules/databases/{controllers/databases.controller.ts,services/databases.service.ts}` (+ spec).
Dashboard: `apps/dashboard/src/domains/databases/{copy.ts,endpoints.ts,hooks.ts,invalidations.ts,model.ts,model.spec.ts,models/{backup-model.ts,backup-model.spec.ts,branch-model.ts,branch-model.spec.ts},components/{backup-destination-panel.tsx,branch-detail-sheet.tsx,database-branch-panel.tsx}}`,
`apps/dashboard/src/domains/backups/{model.ts,model.spec.ts,components/volume-backup-schedules-panel.tsx (new)}`,
`apps/dashboard/src/app/(app)/databases/[databaseId]/_components/tabs/{backups-tab,ha-tab,pitr-tab}.tsx`, `apps/dashboard/src/app/(app)/backups/page.tsx`.
(`apps/dashboard/src/app/(app)/databases/page.tsx` shown in status is G07 saved-views only — G09 did not edit it.)

**Feature 5 observability & alerting** — schema: `packages/schema/src/global/runtime/{alert-evaluator.ts (new),metric-sample.ts (new),log-search.ts (new)}`,
migration 0312. Contracts: `packages/contracts/runtime/modules/observability/{metrics-history.ts (new),log-search.ts (new)}`,
`packages/contracts/bff/modules/alerts/alerts.ts`, `packages/contracts/bff/modules/services/service-observability.ts` (+ `alerts.g09.spec.ts`).
Runtime new dirs only: `apps/api/tier/runtime/src/modules/observability/metrics-history/**`,
`.../observability/log-search/**`. BFF: `apps/api/tier/bff/src/modules/alerts/{alerts.errors.ts,alerts.model.ts,alerts.module? no,repositories/alert-evaluator.repository.ts,services/{alert-credential-status.ts (new),alert-digest-retry.service.ts (new),alert-evaluation.service.ts,alert-rule-signals.ts,alert-rules.service.ts}}`
(+ `*.g09.spec.ts`, `repositories/alert-evaluator.g09.spec.ts`), `apps/api/tier/bff/src/modules/service-observability/{controllers/service-observability.controller.ts,services/{service-observability.service.ts,service-trace-query.ts (new)}}`
(+ `service-trace-query.spec.ts`, `service-observability.g09.spec.ts`). Dashboard:
`apps/dashboard/src/domains/alerts/{copy.ts,model.ts,model.spec.ts}`, `apps/dashboard/src/domains/metrics/{model.ts,model.spec.ts,endpoints.ts,hooks.ts,components/metrics-observability-panels.tsx (new)}`,
`apps/dashboard/src/app/(app)/metrics/page.tsx`, `apps/dashboard/src/app/(app)/settings/alerts/_components/rules/{rule-panel.tsx,rule-sheet.tsx}`.

Docs: `docs/feature-wave/G09-integration.md` (this file).

## Blockers / primary follow-ups

1. Apply shared snippets above: schema global/service barrels + ownership entries (+ optional package subpath
   entries); fleet `preview-protection.controller.ts` registration + authz declaration test merge (+ optional
   `contracts/fleet/modules/previews/index.ts` re-export); runtime `database.module.ts` reaper providers;
   runtime `deployment.module.ts` volume schedule providers; `preview-run.database.ts` `requireDatabaseBackupRoot`;
   runtime `observability.module.ts` controllers/providers + `contracts/runtime/modules/observability/index.ts`
   router entries (preserving G10 nodeId/logs stream additions); optional BFF alerts digest retry provider;
   dashboard preview policy catalogue keys.
2. Rebuild workspace packages (`@deployer/schema`, `@deployer/runtime-contracts`, `@deployer/fleet-contracts`,
   `@deployer/bff-contracts`) before type-check/tests; stale dist currently hides new exports from `bun check`.
3. Regenerate BFF OpenAPI snapshot, dashboard route registry only if any route.info changed (none by G09),
   literal allowlist; review dashboard coverage spec.
4. Note migration 0308 timestamp collision with G08's 0307 (`20261216010800` prefix); directory sort orders
   0307→0308 and `global-migrations.spec.ts` passes; rename primary-side if strict unique timestamps desired.
5. No database migration applied locally; migration SQL verified statically + by static specs, not against live
   Postgres. `check:access-requirements` / `check:contract-implementations` / `check:contract-errors` not run
   (primary gates; new runtime/BFF/fleet procedures carry one middleware each). `service-barrels.spec.ts` will
   pass once ownership/barrel snippets are applied (and concurrent bundles' entries merged).
6. No commit or push; `preview-run.database.ts` still uses cwd fallback until primary applies snippet.
