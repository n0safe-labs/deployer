# H09 integration — Fleet, DR & edge operations

Bundle **H09** of the H-wave (`docs/feature-wave/H00-roadmap.md`): multi-region failover execution
and game-day drills; remote-node hardware/telemetry inventory via the node agent; Kubernetes/Nomad
schedule executors; ACME HTTP-01 challenge solver; external registry tag/manifest mutations.

Worktree `/Users/mathis/.local/share/opencode/worktree/hwave`, branch `hwave`, base `363c03050`.
No manager or worker committed or pushed. H09 did **not** edit shared integration files (global
schema/contract/service/BFF barrels, `table-ownership.ts`, app module registrations, root config,
`infra/**`, dashboard shell/nav/routes/settings-areas/literal allowlist, OpenAPI snapshot, CLI
registration modules). Exact snippets for the primary are in §3; preserve concurrent H06/H07/H08/H10
and H01 node-agent runtime transport edits when applying them. All H09 production files are new
untracked directories/files under `apps/api/tier/{fleet,bff,runtime,node-agent}`,
`packages/contracts/{fleet,bff,runtime}`, `packages/schema`, and `apps/dashboard/src/domains`.

## 1. Slots, tables and migrations claimed

| Slot | Migration                                                                                         | Change                                                                                                                                                        |
| ---- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0358 | `packages/schema/migrations/global/20261216015900_0358_fleet_failover_execution/migration.sql`    | New `fleet_failover_executions`, `fleet_failover_execution_steps`, `fleet_game_day_drills`, `fleet_failover_idempotency_keys`, `fleet_failover_audit_events`. |
| 0359 | `packages/schema/migrations/global/20261216020000_0359_node_telemetry_inventory/migration.sql`    | New `node_telemetry_snapshots`, `node_telemetry_ingests`.                                                                                                     |
| 0360 | `packages/schema/migrations/global/20261216020100_0360_schedule_external_executors/migration.sql` | New `schedule_external_resources`, `schedule_executor_operations`.                                                                                            |
| 0361 | `packages/schema/migrations/global/20261216020200_0361_acme_http01_solver/migration.sql`          | New `acme_http01_accounts`, `acme_http01_orders`, `acme_http01_challenges`, `acme_http01_order_attempts`.                                                     |
| 0362 | `packages/schema/migrations/global/20261216020300_0362_registry_mutations/migration.sql`          | New `registry_mutation_operations`, `registry_tag_policies`.                                                                                                  |

All five reserved slots are used; none reserved/unused. All SQL is idempotent (`CREATE TABLE/INDEX
IF NOT EXISTS`, guarded constraints) so restored volumes can re-run safely. Mirrored Drizzle schema
files and migration specs:

- `packages/schema/src/global/fleet/failover-execution.ts` —
  `fleet_failover_executions` (tenant org, scope/environment, from/to region, mode
  `live|drill`, status, `simulation`, idempotency key, plan/preflight/checkpoint jsonb, refusal
  code/dependency/reason/manual path, `row_version`, actor/timestamps; active-scope partial unique
  index), `fleet_failover_execution_steps` (ordered step/kind/status/attempts/detail/refusal),
  `fleet_game_day_drills` (scenario, simulation true, checklist/results, status),
  `fleet_failover_idempotency_keys` (bound operation/request hash), `fleet_failover_audit_events`
  (append-only actions/details). Spec `failover-execution-migration.spec.ts`.
- `packages/schema/src/global/fleet/node-telemetry.ts` — `node_telemetry_snapshots` (org, node,
  agent identity/version, source `node-agent`, schema version, collected/received/stale/expires
  timestamps, payload hash/bytes, redacted fields; no secret columns), `node_telemetry_ingests`
  (append-only accepted/duplicate/rejected audit ledger with bounded reason, actor/node identity,
  idempotency key, payload hash). Spec `node-telemetry-migration.spec.ts`.
- `packages/schema/src/global/runtime/schedule-executor.ts` — `schedule_external_resources` (tenant,
  schedule, provider `kubernetes|nomad`, external namespace/name/resource identity, status
  `unknown|provisioned|active|suspended|failed|deleted`, refusal/dependency fields, rowVersion,
  ownership partial unique index), `schedule_executor_operations` (append-only
  configure/update/suspend/resume/trigger/sync/delete ledger, idempotency key + request hash,
  status/refusal/dependency/error, actor/timestamps). Spec
  `packages/schema/src/global/runtime/schedule-executor-migration.spec.ts`.
- `packages/schema/src/global/fleet/acme-http01.ts` — `acme_http01_accounts` (scope/org, directory,
  account URL, contact email, sealed `account_key_sealed` via `encryptedText`, JWK thumbprint,
  status), `acme_http01_orders` (org/owner kind/id, idempotency key + request fingerprint, hostname/
  domains, account/order/authz/challenge/finalize/certificate URLs, status, checkpoint, attempt/
  backoff/expiry, refusal fields, public certificate metadata/PEM, sealed
  `certificate_private_key_sealed` via `encryptedText`, actor/timestamps; unique org/idempotency and
  active-host partial unique index), `acme_http01_challenges` (order/domain/token/keyAuthorization/
  thumbprint, status active/consumed/revoked, expiry/consumed/revoked timestamps),
  `acme_http01_order_attempts` (append-only audit ledger of transitions/refusals/retries/polls with
  actor and bounded detail). Spec `acme-http01-migration.spec.ts`.
- `packages/schema/src/global/fleet/registry-mutations.ts` — `registry_mutation_operations`
  (org/registry/repository/action delete_tag|delete_manifest|retag|copy, source/target refs/digests,
  idempotency key + request hash, status pending|succeeded|failed|refused|partial, refusal code/
  dependency/detail, error, actor/timestamps; unique org/registry/action/idempotency key),
  `registry_tag_policies` (org/registry, repository glob, protected tag patterns, enabled,
  created/updated by, rowVersion). Spec `registry-mutations-migration.spec.ts`.
- `packages/schema/src/global-migrations.spec.ts` covers global migration order/table presence.

## 2. What is real

### 2.1 Multi-region failover execution + game-day drills (F1)

- Fleet `apps/api/tier/fleet/src/modules/failover-execution/**`: Drizzle repository persists
  executions, ordered steps, checkpoints, idempotency keys and append-only audit events; row-version
  CAS and active-scope guard prevent concurrent live failovers for a tenant/environment. Service
  drives preflight → step execution → checkpoint persistence → compensation/rollback; resume skips
  completed steps from persisted state; rollback supports `succeeded|partial|failed|rollback_failed|
rolled_back`; failures persist partial/rollback_failed honestly and never report success.
- Live ports: `FailoverFactsPort.live` reads node inventory/Swarm facts and refuses naming the
  missing replication/liveness source instead of inventing healthy values; `FailoverSwitchPort.live`
  honestly refuses `dns_switch_unavailable` with dependency `global-dns-switch` and manual runbook
  path (`docs/feature-wave/B05-dr-runbook.md`). Tests inject fake facts/switch ports through Effect
  service tags to prove the full success/compensation/rollback paths.
- Game-day drills persist `fleet_game_day_drills` with `simulation: true`, run dry-run simulation
  checkpoints and never call the switch port; blocked simulations persist refusal fields.
- BFF `apps/api/tier/bff/src/modules/failover-execution/**` delegates every procedure via
  `ServiceClientRegistry.effectFor('fleet', failoverExecutionContract)` with caller credentials;
  fleet owns rows, tenant scope, role gate, refusals, rollback and audit. Fleet/BFF controllers
  require auth + Cluster read/operate (`requirePlatformRole` operator ceiling on mutations/BFF).
- Dashboard pure model `apps/dashboard/src/domains/dr/failover-execution-model.ts`: renders status/
  tone, refusal guidance/dependency/manual path, preflight steps, step compensation status, stale
  checkpoint warning, simulation labels and canStart/canResume/canRollback matching service rules
  (including rollback of `failed`/`rolled_back`).
- Tests: cross-tenant reads/mutations/rollbacks/drills rejected; idempotent create/start replay;
  conflicts; compensation failure honesty; live switch refusal; risk-free drills.

### 2.2 Remote-node hardware/telemetry inventory (F2)

- Node agent `apps/api/tier/node-agent/src/modules/hardware-telemetry/**` (dedicated new directory;
  H01 runtime-transport files untouched): real `node:os`/`node:fs/promises` probes for CPU/memory/
  disks/OS/GPU/network with per-field null+reason when unavailable, bounded text/counts, secret-key
  redaction recorded as `redactedFields`, canonical payload hash/idempotency key and a lifecycle
  publisher that posts immediately and every `HARDWARE_TELEMETRY_INTERVAL_MS` (5 minutes). Transport
  signs a short-lived system-actor claim (`aud: fleet`, source `node-agent`, subject node id,
  organization deliveryId) with the node's platform secret and POSTs `/node-telemetry/ingest`;
  missing secret/non-2xx fails honestly (no fake ack). Current identity binds
  `DEFAULT_ORGANIZATION_ID` (single default org; multi-org node binding is a follow-up).
- Fleet `apps/api/tier/fleet/src/modules/node-telemetry/**`: ingest requires
  `requireSystemActor('fleet')` + delegated access, verifies claim binding/node identity/tenant,
  strict payload bounds, node exists/not revoked, idempotency key/hash conflict, strips/records
  secret-bearing keys, persists snapshot + append-only ingest audit (accepted/duplicate/rejected)
  and audits refusals; reads require auth + `Node.can('read')`, derive tenant from context and
  reject cross-tenant reads; no snapshot = `unknown`, stale = `stale` with reason, never healthy.
- BFF `apps/api/tier/bff/src/modules/node-telemetry/**`: screens forward reads via
  `effectFor('fleet', nodeTelemetryContract)`; ingest re-signs a fleet-audience system claim from
  the verified system actor using `PlatformSecret`; typed errors; delegated access middleware.
- Dashboard pure model `apps/dashboard/src/domains/fleet/models/node-telemetry-model.ts`: maps
  snapshots to CPU/memory/disks/OS/GPU/network views with honest unknown/stale/fresh labels and
  redacted field display.

### 2.3 Kubernetes/Nomad schedule executors (F3)

- Runtime `apps/api/tier/runtime/src/modules/schedule-executors/**`: persists external executor
  mapping (`schedule_external_resources`) + operation ledger over `DatabasePort`. Real HTTP adapters
  speak Kubernetes batch/v1 CronJob API (server-side apply, merge-patch suspend, Job create/list
  with idempotent 409 handling, delete) and Nomad periodic job API (submit/read/stop/allocs/
  deployment) over injectable `fetch`. Service enforces schedule source/project access via
  `ProjectAccessService` using stored schedule → service → project (never caller-supplied tenant),
  validates cron/name/namespace/placement/multi-step/ownership conflict, enforces rowVersion CAS and
  idempotency key + request hash replay/conflict, redacts secrets, and keeps sync failure status
  `unknown` (never coerced to active). Dependency refusals name Kubernetes cluster credentials or
  `NOMAD_ADDR`/`NOMAD_TOKEN` with manual paths; upstream errors map typed; missing external
  dependency persists refused operation and never fakes success.
- BFF `apps/api/tier/bff/src/modules/schedule-executors/**`: delegates all procedures through
  `effectFor('runtime', scheduleExecutorsContract)` using the caller's credentials; mapper preserves
  unknown/failed/refused fields. (Runtime contract only accepts `scheduleId`; BFF URL `serviceId`
  is not revalidated there, but runtime still resolves stored schedule project access.)
- Dashboard pure model `apps/dashboard/src/domains/schedules/models/schedule-executor-model.ts`:
  state/mappings/operations/refusal rendering with unknown/failed never shown active.
- Tests cover K8s CronJob provision/idempotency/update/suspend/resume/trigger/sync/delete, Nomad
  periodic job parity, partial upstream failure persistence, missing credentials, interval refusal,
  cross-tenant/tampered mapping rejection, ownership conflicts, role ceiling and read/write access.

### 2.4 ACME HTTP-01 challenge solver (F4)

- Fleet `apps/api/tier/fleet/src/modules/acme-http01/**`: real persisted RFC 8555 state machine over
  injectable-`fetch` transport (`AcmeHttp01FetchTransport`: directory, nonce/JWS ES256 signing,
  badNonce retry, POST-as-GET, Retry-After, certificate download). Persists account key (sealed),
  order, authorization/challenge URLs, challenge tokens/key authorization, checkpoints, attempt/
  backoff metadata, finalize CSR/private key (sealed), downloaded certificate and validated X.509
  metadata/serial/fingerprint/SANs. Every transition is persisted before the next remote call;
  resume skips completed remote creates/responds/finalizes; retries are idempotent and bounded;
  stale/expired orders persist terminal `expired` refusals; cancel/retry persist state. Views never
  expose private key material; certificate PEM is public and only stored after parse/signature/
  key-match/hostname/SAN/validity validation.
- Encryption at rest: schema uses `encryptedText` codecs `account_key_sealed` and
  `certificate_private_key_sealed`; repository/views never expose them; no private key/PEM secret
  column.
- Challenge handler port `Http01ChallengeHandlerPort` + live repository lookup + public raw fleet
  route `GET /.well-known/acme-challenge/:token` (`acme-http01.challenge.controller.ts`): returns
  exact keyAuthorization only for an active, unexpired token matching the normalized request host;
  all negative cases return the same empty 404 with no token enumeration. Optional
  `AcmeHttp01ReachabilityProbePort` can be bound; absent probe is explicitly allowed unless runtime
  requires it.
- Empty configured `TlsSettingsService.acme.email`/`caDirectoryUrl` now fall back to runtime/default
  values instead of failing start; input overrides still win.
- Fleet controller requires auth + `Edge.can('read'|'manage')` + admin/operator platform role
  ceiling; BFF `apps/api/tier/bff/src/modules/acme-http01/**` delegates with caller credentials and
  `accessDelegated`; tenant derived from request context, cross-tenant reads/mutations rejected;
  idempotency key + fingerprint conflict and active-host uniqueness; append-only
  `acme_http01_order_attempts` audit ledger with actor/refusal metadata; wildcard domains refuse
  before CA calls with DNS-01/manual path.
- H10 seam `apps/api/tier/bff/src/modules/acme-http01/status-page-custom-domain.adapter.ts`:
  structural mirror of H10's `AcmeCertificateSolverPort` (no H10 imports/edits), calls fleet order
  API with caller credentials and idempotency key `status-page-domain:<domainId>`, owner
  `status_page_custom_domain`. Maps valid order → `issued`+`certificatePem`, active → `pending`,
  stored terminal failed → retry once. Parses real oRPC wire `FAILED_DEPENDENCY` message
  `ACME HTTP-01 <code>: <detail> [dependency: ...; manual path: ...]` and structured errors, so
  refusal codes/dependencies/manual paths survive; only unavailability codes/dependency errors map
  to `unavailable`, other refusals map to `failed` with redacted bounded detail.
- Dashboard pure model `apps/dashboard/src/domains/certificates/models/acme-http01.ts`: status
  words, expiry/renewal window, failure hints (wildcard/DNS-01, challenge handler unavailable, CA
  rate limit, timeouts, cert validation, auth invalid, cancelled, expired) and public certificate
  summary; redacts private-key blocks and never exposes PEM/private key.

### 2.5 External registry tag/manifest mutations (F5)

- Fleet `apps/api/tier/fleet/src/modules/registry-mutations/**`: real OCI Distribution client
  (`registry-mutation-client.ts`) with Basic/Bearer challenge auth and token cache, request
  timeouts, digest verification, 405 immutable and 429 retry-after mapping, referrer lookup, blob
  existence checks and secret redaction. Service persists operation ledger before upstream calls
  (pending → succeeded/failed/refused/partial), enforces protected-tag policies (`registry_tag_policies`)
  before any upstream call, rejects protected/immutable tags, digest mismatch, shared-tag/referrer
  and missing-blob copy risks, enforces idempotency key + request hash per org/registry/action and
  tenant scoping; cross-tenant reads/mutations hidden; operator role ceiling + Registry read/write
  capability + `requirePlatformRole`; credential port reads existing encrypted registry rows and
  refuses disabled/missing credentials typed; outputs/results never include credentials.
- BFF `apps/api/tier/bff/src/modules/registry-mutations/**`: delegates all procedures via
  `effectFor('fleet', registryMutationsContract)` with caller credentials; never reshapes failed/
  refused into success. Controller implements BFF contract `registryMutations` with `requireAuth` +
  `accessDelegated`.
- Dashboard pure model `apps/dashboard/src/domains/registries/models/mutations-model.ts`: renders
  tags/manifests/operations/policies, protected/refusal/dependency states and redacted errors;
  unknown/failed never shown succeeded.
- Honest limits: policy create/update/delete update row metadata (`createdBy`/`updatedBy`) but are
  not written to the operation ledger (ledger action enum covers delete_tag/delete_manifest/retag/
  copy); fleet `registryMutationsContract`/`acmeHttp01Contract` are plain records accepted
  structurally (optional `oc.router` wrap not required).

## 3. Shared-file integration snippets (NOT applied — primary-owned)

### 3.1 Schema global barrels, service barrels and ownership

`packages/schema/src/global/fleet/index.ts` append:

```ts
export * from './failover-execution'
export * from './node-telemetry'
export * from './registry-mutations'
export * from './acme-http01'
```

`packages/schema/src/global/runtime/index.ts` append:

```ts
export * from './schedule-executor'
```

`packages/schema/src/service/fleet/index.ts` append:

```ts
export {
    fleetFailoverAuditEvents,
    fleetFailoverExecutionSteps,
    fleetFailoverExecutions,
    fleetFailoverIdempotencyKeys,
    fleetGameDayDrills,
} from '../../global/fleet/failover-execution'
export {
    nodeTelemetryIngests,
    nodeTelemetrySnapshots,
} from '../../global/fleet/node-telemetry'
export {
    registryMutationOperations,
    registryTagPolicies,
} from '../../global/fleet/registry-mutations'
export {
    acmeHttp01Accounts,
    acmeHttp01Challenges,
    acmeHttp01OrderAttempts,
    acmeHttp01Orders,
} from '../../global/fleet/acme-http01'
```

`packages/schema/src/service/runtime/index.ts` append:

```ts
export {
    scheduleExecutorOperations,
    scheduleExternalResources,
} from '../../global/runtime/schedule-executor'
```

`packages/schema/src/ownership/table-ownership.ts` inside `TABLE_OWNERSHIP` add:

```ts
    // H09 F1 – failover execution / drills
    fleet_failover_executions: 'fleet',
    fleet_failover_execution_steps: 'fleet',
    fleet_game_day_drills: 'fleet',
    fleet_failover_idempotency_keys: 'fleet',
    fleet_failover_audit_events: 'fleet',
    // H09 F2 – node hardware/telemetry inventory
    node_telemetry_snapshots: 'fleet',
    node_telemetry_ingests: 'fleet',
    // H09 F3 – schedule executors
    schedule_external_resources: 'runtime',
    schedule_executor_operations: 'runtime',
    // H09 F4 – ACME HTTP-01 solver
    acme_http01_accounts: 'fleet',
    acme_http01_orders: 'fleet',
    acme_http01_challenges: 'fleet',
    acme_http01_order_attempts: 'fleet',
    // H09 F5 – registry mutations
    registry_mutation_operations: 'fleet',
    registry_tag_policies: 'fleet',
```

`packages/schema/package.json` already has the `./*` wildcard resolving source twins; optional
explicit entries for `./global/fleet/{failover-execution,node-telemetry,registry-mutations,acme-http01}`
and `./global/runtime/schedule-executor` can be added for build/type declaration parity.

### 3.2 Fleet and runtime contract barrels

`packages/contracts/fleet/index.ts`:

```ts
export * from './modules/failover-execution'
export * from './modules/node-telemetry'
export * from './modules/registry-mutations'
export * from './modules/acme-http01'

import { failoverExecutionContract } from './modules/failover-execution'
import { nodeTelemetryContract } from './modules/node-telemetry'
import { registryMutationsContract } from './modules/registry-mutations'
import { acmeHttp01Contract } from './modules/acme-http01'
```

Add to `fleetServiceContract = oc.router({ ... })`:

```ts
    failoverExecution: failoverExecutionContract,
    nodeTelemetry: nodeTelemetryContract,
    registryMutations: registryMutationsContract,
    acmeHttp01: acmeHttp01Contract,
```

`packages/contracts/runtime/index.ts`:

```ts
export * from './modules/schedule-executors'

import { scheduleExecutorsContract } from './modules/schedule-executors/contracts'
```

Add `scheduleExecutors: typeof scheduleExecutorsContract` to the explicit `runtimeContract` type
and `scheduleExecutors: scheduleExecutorsContract` to the `oc.router({ ... })` object.

### 3.3 BFF contract barrel

`packages/contracts/bff/index.ts`:

```ts
import { bffFailoverExecutionContract } from './modules/failover-execution/contract'
import { nodeTelemetryContract } from './modules/node-telemetry/node-telemetry'
import { bffScheduleExecutorsContract } from './modules/schedule-executors/schedule-executors'
import { bffRegistryMutationsContract } from './modules/registry-mutations/registry-mutations'
import { acmeHttp01Contract } from './modules/acme-http01/acme-http01'
```

Add to `BffContractShape`:

```ts
failoverExecution: typeof bffFailoverExecutionContract
nodeTelemetry: typeof nodeTelemetryContract
scheduleExecutors: typeof bffScheduleExecutorsContract
registryMutations: typeof bffRegistryMutationsContract
acmeHttp01: typeof acmeHttp01Contract
```

Add to `bffContract: BffContractShape = oc.router({ ... })`:

```ts
    failoverExecution: bffFailoverExecutionContract,
    nodeTelemetry: nodeTelemetryContract,
    scheduleExecutors: bffScheduleExecutorsContract,
    registryMutations: bffRegistryMutationsContract,
    acmeHttp01: acmeHttp01Contract,
```

Star exports:

```ts
export * from './modules/failover-execution'
export * from './modules/node-telemetry'
export * from './modules/schedule-executors'
export * from './modules/registry-mutations'
export * from './modules/acme-http01'
```

`packages/contracts/bff/package.json` has the `./*` wildcard resolving source twins; optional
explicit subpath entries can mirror H10 for build declaration parity. The BFF failover contract
must not declare a router `prefix: '/fleet/failover'` because its procedure paths already include
`/fleet/failover/...` (fixed in tree; double prefix would duplicate the route).

### 3.4 Guard specs and raw challenge route

`apps/api/tier/fleet/src/contract-surface.spec.ts` — import and add all four namespaces to the local
`contract = oc.router({ ... })`:

```ts
    failoverExecution: failoverExecutionContract,
    nodeTelemetry: nodeTelemetryContract,
    registryMutations: registryMutationsContract,
    acmeHttp01: acmeHttp01Contract,
```

(`failoverExecutionContract`, `nodeTelemetryContract`, `registryMutationsContract`,
`acmeHttp01Contract` from `@deployer/fleet-contracts`.)

`apps/api/tier/fleet/src/authz-declarations.spec.ts` — imports:

```ts
import { AcmeHttp01Controller } from './modules/acme-http01/controllers/acme-http01.controller'
import { FailoverExecutionController } from './modules/failover-execution/controllers/failover-execution.controller'
import { NodeTelemetryController } from './modules/node-telemetry/node-telemetry.controller'
import { RegistryMutationsController } from './modules/registry-mutations/controllers/registry-mutations.controller'
```

Add to `converted` map (and matching entries to the exact count expectation array):

```ts
    ['acmeHttp01', auditController(new AcmeHttp01Controller(), 'acmeHttp01')],
    ['failoverExecution', auditController(new FailoverExecutionController(), 'failoverExecution')],
    ['nodeTelemetry', auditController(new NodeTelemetryController(), 'nodeTelemetry')],
    ['registryMutations', auditController(new RegistryMutationsController(), 'registryMutations')],
```

Count expectations: `['acmeHttp01', 7]`, `['failoverExecution', 10]`, `['nodeTelemetry', 3]`,
`['registryMutations', 13]`.

`apps/api/tier/runtime/src/contract-surface.spec.ts` — import `scheduleExecutorsContract` from
`@deployer/runtime-contracts` and add to the local `contract = oc.router({ ... })`:

```ts
    scheduleExecutors: scheduleExecutorsContract,
```

`apps/api/tier/bff/src/orpc/http-surface.spec.ts` needs no edit once §3.3 lands: every H09 BFF
controller implements an oRPC contract route, and H09 adds no raw BFF route. The ACME HTTP-01
challenge route is a raw fleet route `GET /.well-known/acme-challenge/:token` outside the oRPC
contract; the edge/proxy must route that path to the fleet service for custom domains (no BFF
`NON_CONTRACT_ROUTES` entry). Platform-audit mapper needs no H09 entries: BFF mutations are recorded
by the generic interceptor; fleet writes its own persisted audit/attempt/operation/ingest ledgers.

### 3.5 Module registrations

`apps/api/tier/fleet/src/app.module.ts`:

```ts
import { AcmeHttp01Module } from './modules/acme-http01/acme-http01.module'
import { FailoverExecutionModule } from './modules/failover-execution/failover-execution.module'
import { NodeTelemetryModule } from './modules/node-telemetry/node-telemetry.module'
import { RegistryMutationsModule } from './modules/registry-mutations/registry-mutations.module'
```

Add to `FleetServiceModule.imports`:

```ts
        AcmeHttp01Module,
        FailoverExecutionModule,
        NodeTelemetryModule,
        RegistryMutationsModule,
```

`apps/api/tier/bff/src/bff.module.ts`:

```ts
import { AcmeHttp01Module } from './modules/acme-http01/acme-http01.module'
import { FailoverExecutionModule } from './modules/failover-execution/failover-execution.module'
import { NodeTelemetryModule } from './modules/node-telemetry/node-telemetry.module'
import { RegistryMutationsModule } from './modules/registry-mutations/registry-mutations.module'
import { ScheduleExecutorsModule } from './modules/schedule-executors/schedule-executors.module'
```

Add to `BffModule.imports`:

```ts
        AcmeHttp01Module,
        FailoverExecutionModule,
        NodeTelemetryModule,
        ScheduleExecutorsModule,
        RegistryMutationsModule,
```

`apps/api/tier/runtime/src/app.module.ts`:

```ts
import { ScheduleExecutorsModule } from './modules/schedule-executors/schedule-executors.module'
```

Add to `RuntimeServiceModule.imports`:

```ts
        ScheduleExecutorsModule,
```

`apps/api/tier/node-agent/src/app.module.ts` (feature 2 dedicated wiring; no H01 runtime transport
edit):

```ts
import { HardwareTelemetryModule } from './modules/hardware-telemetry/hardware-telemetry.module'
```

Add to `NodeAgentServiceModule.imports`:

```ts
        HardwareTelemetryModule,
```

### 3.6 H10 status-page custom-domain ACME seam (H10-owned file — not edited by H09)

`apps/api/tier/bff/src/modules/status-domains/status-domains.module.ts` currently binds
`AcmeCertificateSolverPort` to `AcmeCertificateSolverUnavailable.live`. Primary/H10 changes the
provider to the H09 adapter (structural types match H10's port exactly):

```ts
import { ServiceClientRegistry } from '@/clients/service-registry'

import { createStatusPageCustomDomainAcmeAdapter } from '../acme-http01/status-page-custom-domain.adapter'
```

```ts
            {
                provide: AcmeCertificateSolverPort,
                inject: [ServiceClientRegistry],
                useFactory: (clients: ServiceClientRegistry) =>
                    createStatusPageCustomDomainAcmeAdapter(clients),
            },
```

`H10-integration.md`'s note that no ACME adapter exists in this worktree is superseded once this
binding is applied; manual PEM install remains the fallback. The adapter ignores H10's ownership
`challengeName`/`challengeToken` (those are DNS ownership values; the solver persists and serves its
own HTTP-01 challenge token). ACME HTTP-01 orders for custom domains use owner kind
`status_page_custom_domain` and the idempotency key `status-page-domain:<domainId>`.

### 3.7 Dashboard routes/nav/UI mount points

H09 adds **only pure models and model tests**; no new route pages/components, endpoints/hooks/copy
modules, route registry, nav links, settings areas or literal allowlist entries were added. Existing
screens/pages are untouched. After §3.3 + regeneration, the BFF namespaces are
`orpc.failoverExecution`, `orpc.nodeTelemetry`, `orpc.registryMutations`,
`orpc.scheduleExecutors`, `orpc.acmeHttp01`. Primary mounting follow-ups:

- `apps/dashboard/src/domains/fleet/endpoints.ts`: add
  `nodeTelemetryInventory: orpc.nodeTelemetry.inventory` and
  `nodeTelemetrySnapshots: orpc.nodeTelemetry.snapshots`; hooks + mount telemetry in
  `apps/dashboard/src/app/(app)/fleet/nodes/[nodeId]/page.tsx` beside `NodeFactsPanel`.
- `apps/dashboard/src/domains/registries/endpoints.ts`: add `orpc.registryMutations.*` aliases
  (listTags/listManifests/getManifest/deleteTag/deleteManifest/retag/copy/listOperations/
  getOperation/listPolicies/createPolicy/updatePolicy/deletePolicy); hooks + mount mutations UI in
  `/settings/registries`.
- `apps/dashboard/src/domains/schedules/endpoints.ts`: add `orpc.scheduleExecutors.*` aliases;
  hooks + mount executor UI in `/schedules`.
- `apps/dashboard/src/domains/certificates/endpoints.ts`: add `orpc.acmeHttp01.*` aliases
  (start/resume/status/list/cancel/retry/attempts); hooks + mount ACME model in
  `/network/certificates`.
- New DR screen (if desired): create `apps/dashboard/src/domains/dr/endpoints.ts` with
  `orpc.failoverExecution.*` aliases, hooks/panel/page/route.info, then register the route in
  `apps/dashboard/src/routes/index.ts` and add nav/i18n entries. No such files exist yet; do not
  add literals outside the copy/i18n flow or they need the literal allowlist regeneration.

### 3.8 CLI registrations

None. H09 does not add CLI commands, client services, or command-module registrations; no
`apps/cli/**` edits are required.

### 3.9 OpenAPI / SDK / docs / literal allowlist regeneration

After applying §3.1–§3.5, primary regenerates the BFF OpenAPI snapshot/SDK generated types+client/
docs API reference, dashboard route registry/literal allowlist, and rebuilds workspace package
dist/declarations before final typecheck (no new dependencies; lockfile unchanged). Expected new
BFF namespaces and routes:

- `failoverExecution`: `/fleet/failover/executions` (POST create, GET list),
  `/fleet/failover/executions/start|resume|rollback` (POST), `/fleet/failover/executions/get`
  (GET), `/fleet/failover/drills` (POST create, GET list), `/fleet/failover/drills/run` (POST),
  `/fleet/failover/drills/get` (GET).
- `nodeTelemetry`: `/node-telemetry/ingest` (POST), `/node-telemetry/{nodeId}` (GET),
  `/node-telemetry/{nodeId}/snapshots` (GET).
- `scheduleExecutors`: `/services/{serviceId}/schedules/{scheduleId}/executor` (GET),
  `.../operations` (GET), `.../configure|mapping|suspend|resume|trigger|sync` (POST/PATCH/DELETE
  per contract), `.../mapping` (GET/PATCH per contract).
- `registryMutations`: `/settings/registries/mutations/{tags,manifests,manifest,delete-tag,delete-manifest,retag,copy,operations,policies,...}`
  per contract paths/prefix.
- `acmeHttp01`: `/certificates/acme-http-01/orders` (POST/GET),
  `/certificates/acme-http-01/orders/{id}` (GET),
  `/certificates/acme-http-01/orders/{id}/{resume,cancel,retry,attempts}`.

Runtime contract adds `scheduleExecutors` (`/schedule-executors/{scheduleId}...`) for parity
artifacts; fleet service contract adds the four fleet namespaces; fleet raw challenge route remains
outside the contract.

## 4. Typed refusals, external dependencies, degraded paths

- **F1 failover**: `FailoverPreflightRefusedError` (`dependency_missing`, 424) with persisted
  code/dependency/reason/manualPath; live switch `dns_switch_unavailable` dependency
  `global-dns-switch` + B05 runbook manual path; live facts refuse naming missing replication/
  liveness source (`replication_facts_unavailable`, `replication-lag`) rather than inventing healthy
  values; `FailoverExecutionConflictError` conflict for active executions/idempotency/state. Live
  production failover and production drills remain honestly refused until real DNS switch and
  replication/liveness port adapters are bound. Never fabricates success.
- **F2 node telemetry**: ingest refusals codes `agent_identity_invalid`, `identity_mismatch`,
  `malformed_payload`, `payload_too_large`, `idempotency_key_invalid`, `idempotency_key_mismatch`,
  `idempotency_conflict`, `unknown_node`, `node_revoked`, `collected_at_in_future`,
  `unknown_organization`; `NodeTelemetryAuditUnavailable` (`dependency_missing`) if ledger cannot be
  written. External: real node os/fs probes, node platform secret for signed system claim, fleet
  Postgres. Reads return `unknown`/`stale` with reason when missing/expired; expired snapshots are
  not pruned by a worker yet. Node agent currently uses `DEFAULT_ORGANIZATION_ID` (single-org
  default; per-node organization binding is future work).
- **F3 schedule executors**: `ScheduleExecutorRefused` validation codes `cron_invalid`,
  `interval_unsupported`, `name_invalid`, `namespace_invalid`, `namespace_not_allowed`,
  `placement_mismatch`, `multi_step_unsupported`, `mapping_missing`, `mapping_scope_mismatch`,
  `ownership_conflict`, `source_unavailable`, `workload_unavailable`, `invalid_config`;
  `ScheduleExecutorDependencyMissing` (`dependency_missing`) naming `kubernetes-cluster-credentials`
  / Kubernetes cluster config or `nomad-config` (`NOMAD_ADDR`/`NOMAD_TOKEN`) with
  `KUBERNETES_MANUAL_PATH`/`NOMAD_MANUAL_PATH`; `ScheduleExecutorUpstreamFailed` (`bad_gateway`,
  provider/operation/status/reason); `ScheduleExecutorIdempotencyConflict` (`conflict`). Sync failure
  persists `unknown`, never `active`. External: K8s/Nomad HTTP APIs; no AbortSignal timeout on the
  K8s/Nomad adapter yet (known limitation). BFF passes `serviceId` in route but runtime contract
  takes `scheduleId`; runtime still verifies stored schedule → project membership.
- **F4 ACME**: `AcmeHttp01Refused` (`dependency_missing`, 424) with persisted code/dependency/
  detail/manualPath; refusals name ACME CA (`ACME CA (<directory>)`), `DNS-01` for wildcards,
  `HTTP-01 challenge handler` / `HTTP-01 challenge reachability`, ACME account/order/certificate
  validation; codes include `wildcard_requires_dns01`, `challenge_unsupported`,
  `challenge_token_invalid`, `challenge_token_conflict`, `challenge_service_unavailable`,
  `challenge_expired`, `challenge_probe_failed`, `account_unavailable`, `account_disabled`,
  `order_expired`, `order_stale`, `authorization_timeout`, `authorization_invalid`,
  `acme_order_timeout`, `acme_order_failed`, `acme_challenge_failed`, `acme_rate_limited`,
  `acme_directory_failed`, `acme_nonce_failed`, `acme_account_failed`, `acme_finalize_failed`,
  `acme_certificate_download_failed`, `certificate_parse_failed`, `certificate_signature_invalid`,
  `certificate_key_mismatch`, `certificate_hostname_mismatch`, `certificate_expired`,
  `certificate_not_yet_valid`, plus `cancelled` cancellation. Manual paths
  `ACME_HTTP01_MANUAL_PATH`, `ACME_HTTP01_WILDCARD_MANUAL_PATH`,
  `ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH`. Challenge handler returns uniform empty 404 for
  inactive/expired/mismatched tokens. H10 adapter maps unavailable codes to `unavailable` with
  dependency/manual path; other refusals to `failed` with code/dependency/manual path; active order
  to `pending`. External: CA directory/network/fetch, DNS for wildcard, edge serving challenge token;
  configured `TlsSettingsService` empty email/directory fall back to defaults.
- **F5 registry mutations**: `RegistryMutationForbidden` forbidden; `RegistryMutationConflict`
  conflict (idempotency key reuse/payload mismatch); `RegistryMutationRefused` conflict with
  code/dependency/reason for protected-tag policy, immutable registry (405), digest mismatch,
  shared-tag/referrer safety, missing blobs; `RegistryMutationDependencyRefused`
  (`dependency_missing`) naming registry auth/network/upstream or ledger; `RegistryMutationLedgerUnavailable`
  (`bad_gateway`). External: registry host Basic/Bearer auth, network, existing encrypted registry
  credential rows. Failed/refused rows returned honestly; credentials redacted from details/outputs.
  Policy create/update/delete are row-level audit only.

## 5. Validation actually run

All commands were targeted only; no `tsc`/`bun x tsc`, no builds, no `bun install`, no
whole-workspace vitest, no root-wide lint/format. A temporary workspace-source vitest alias config
(`h09-vitest.tmp.mts`) was used only for contract package specs and removed after validation.

- `cd apps/api/tier/fleet && bun --bun vitest run --config vitest.config.mts src/modules/failover-execution src/modules/node-telemetry src/modules/registry-mutations src/modules/acme-http01`
  → **10 files / 94 tests passed** (failover 2/20, node-telemetry 3, registry-mutations 2, ACME 3/28).
- `cd apps/api/tier/bff && bun --bun vitest run --config vitest.config.mts src/modules/failover-execution src/modules/node-telemetry src/modules/registry-mutations src/modules/schedule-executors src/modules/acme-http01`
  → **11 files / 31 tests passed** (failover 2/5, node-telemetry 3, registry-mutations 1,
  schedule-executors 3, ACME 2/11).
- `cd apps/api/tier/runtime && bun --bun vitest run --config vitest.config.mts src/modules/schedule-executors`
  → **4 files / 31 tests passed**.
- `cd apps/api/tier/node-agent && bun --bun vitest run --config vitest.config.mts src/modules/hardware-telemetry`
  → **2 files / 10 tests passed**.
- `cd packages/schema && bun --bun vitest run --config vitest.config.mts src/global-migrations.spec.ts src/global/fleet/failover-execution-migration.spec.ts src/global/fleet/node-telemetry-migration.spec.ts src/global/runtime/schedule-executor-migration.spec.ts src/global/fleet/acme-http01-migration.spec.ts src/global/fleet/registry-mutations-migration.spec.ts`
  → **6 files / 22 tests passed**.
- `cd apps/dashboard && bun --bun vitest run --config vitest.config.mts src/domains/dr/failover-execution-model.spec.ts src/domains/fleet/models/node-telemetry-model.spec.ts src/domains/registries/models/mutations-model.spec.ts src/domains/schedules/models/schedule-executor-model.spec.ts src/domains/schedules/schedule-form.spec.ts src/domains/certificates/models/acme-http01.spec.ts`
  → **6 files / 54 tests passed**.
- Contracts via temporary workspace-source alias config (deleted after):
    - `cd packages/contracts/bff`: node-telemetry + schedule-executors specs → **2 files / 3 tests passed**.
    - `cd packages/contracts/fleet`: node-telemetry spec → **1 file / 4 tests passed**.
    - `cd packages/contracts/runtime`: schedule-executors spec → **1 file / 3 tests passed**.
- Agent-specific runs after fixes: ACME fleet 3 files/28 tests; ACME BFF 2 files/11 tests;
  failover fleet 2/20; failover BFF 2/5; dashboard DR model 1/10.
- Scoped type check: `bun check --no-script --no-follow-imports packages/schema/src/global/fleet/failover-execution.ts packages/schema/src/global/fleet/node-telemetry.ts packages/schema/src/global/runtime/schedule-executor.ts packages/schema/src/global/fleet/acme-http01.ts packages/schema/src/global/fleet/registry-mutations.ts`
  → **✓ No type errors in 5 files**.
- Formatting: `bun fmt --check` over all H09 TS/TSX files and `bun fmt` on touched files →
  passed; SQL migrations excluded (Bun formatter has no SQL parser).
- Guard suites (`contract-surface`, `http-surface`, `authz-declarations`, `table-ownership`,
  `service-barrels`, schema global barrels) were not run before §3 wiring because shared barrels
  and registrations are primary-owned; they are expected to pass once snippets are applied.

## 6. Blockers / primary follow-ups

1. Apply §3.1–§3.5 shared snippets in order: schema global + service barrels/ownership → fleet/
   runtime contract barrels → BFF contract barrel → guard spec updates → module registrations.
   Preserve concurrent H06/H07/H08/H10 edits.
2. Apply §3.6 H10 status-domains adapter binding (H10-owned file) and correct H10-integration note;
   route `/.well-known/acme-challenge/*` to fleet at the edge.
3. Regenerate BFF OpenAPI snapshot, SDK types/client/docs API reference, runtime/fleet contract parity
   artifacts, dashboard routes/literal allowlist; rebuild workspace dependencies/declarations.
4. Mount H09 dashboard models/endpoints (see §3.7); no new route/nav/CLI files were added by H09.
5. Honest limits to keep visible: live failover switch/replication facts refuse until real ports
   exist; node-agent telemetry binds default org; schedule executor adapter lacks fetch timeout and
   BFF ignores `serviceId` (runtime project access still enforces); registry policy changes are
   row-level audit only; no expired-snapshot pruning worker.
6. Workspace packages have no built `dist` in this concurrent uncommitted worktree; contract/CLI
   package vitest needs workspace-source alias config or rebuilt packages. No temp config remains.
7. No schema/migration edits or edits to H01 node-agent runtime transport files; no commits/pushes.

## 7. Commit plan

None — manager and workers never commit or push; primary integrates, validates, commits and pushes.
