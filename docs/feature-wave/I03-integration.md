# I03 integration — Runtime edge, DR, notifications & backups

Bundle **I03** of the I-wave (`docs/feature-wave/I00-roadmap.md`): status-page
custom-domain routing/TLS lane + ACME HTTP-01 solver binding; mesh-gateway edge
provider; heartbeat monitor notification delivery; managed backup destinations;
live multi-region failover traffic switch/relinquish adapter.

Worktree `/Users/mathis/.local/share/opencode/worktree/iwave`, branch `iwave`,
base `7e403e6b8`. No worker/manager committed or pushed. No shared barrel,
ownership table, app module registration, root config, `infra/**`, dashboard
shell/nav, or existing schema/migration was edited. Exact snippets for the
primary are in §3.

## 1. Slots, tables and migrations claimed

| Slot | Migration                                                                                     | Change                                                                                                                                                                                                                         |
| ---- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0378 | `packages/schema/migrations/global/20261216021900_0378_status_domain_routing/migration.sql`    | New `status_page_domain_route_bindings` (one binding per domain, `published/refused/withdrawn`, target/tls lane/refusal fields) and `status_page_domain_certificate_versions` (ordered public X.509 metadata history, `active/superseded/revoked`; no private key/PEM). |
| 0379 | **Unused**                                                                                    | Mesh-gateway edge provider needs no schema (existing `cluster_nodes.labels` + `node_network_config`, provider state in `EdgeStateStore`).                                                                                       |
| 0380 | `packages/schema/migrations/global/20261216022100_0380_heartbeat_notification_deliveries/migration.sql` | New `heartbeat_notification_deliveries` (per-event/per-channel ledger, deterministic `delivery_event_id`, attempts/backoff/claim lease, unrouted not_configured row, dedupe unique).                                             |
| 0381 | `packages/schema/migrations/global/20261216022200_0381_backup_destinations/migration.sql`     | New `backup_destinations` (org-scoped names, kind, source fields, `credentials_sealed` via `encryptedText`, honest test status) and `backup_schedule_destination_bindings` (singleton schedule → destination binding).          |
| 0382 | **Unused**                                                                                    | Failover switch reuses existing `fleet_failover_executions`/steps/audit JSONB persistence.                                                                                                                                      |

All SQL is idempotent (`IF NOT EXISTS` / guarded constraints). Drizzle schema files
and migration specs:
- `packages/schema/src/global/platform/status-domain-routing.ts` (+ `status-domain-routing-migration.spec.ts`)
- `packages/schema/src/global/platform/heartbeat-notification.ts` (+ `heartbeat-notification-migration.spec.ts`)
- `packages/schema/src/global/platform/backup-destination.ts` (+ `backup-destination-migration.spec.ts`)

## 2. What is real

### 2.1 Status-page custom-domain routing/TLS lane + ACME solver (0378)

- `apps/api/tier/bff/src/modules/status-domains/**`:
  - Live module already bound `AcmeCertificateSolverPort` to the H09 HTTP-01 fleet adapter
    (`createStatusPageCustomDomainAcmeAdapter`, key `status-page-domain:<domainId>`); kept and
    covered by `status-domains.module.spec.ts`. `acme_solver_unavailable` only when the port is
    absent or adapter reports true unavailability.
  - New `StatusDomainRoutePort` + `StatusDomainRoutePublisher` resolves the enabled public lane
    (refuses when paused/missing), active edge TLS mode and `PlatformWebTargetService`; persists
    `published|refused|withdrawn` binding with target (`api|container|url`) and `tlsLane`
    (`public|public-tls`) / `tlsMode` (`acme|edge|none`). No fabricated published route.
  - `renewCertificate` (only inside 30-day renewal window; `renewal_not_due` otherwise) and
    `rollbackCertificate` (restores a previous certificate metadata version or refuses typed
    `no_previous_certificate|previous_certificate_expired|previous_certificate_invalid|target_version_not_found|target_version_revoked`); idempotent retry/version history persisted; audit on every
    attempt/refusal/transition.
  - `verify` publishes best-effort when wired (refusal persisted + audited; explicit
    `publishRoute` returns the typed refusal); `remove`/failed verification withdraw the binding.
  - New controller `StatusDomainsRoutingController` over new contract
    `packages/contracts/bff/modules/status-domains/routing.ts`: `POST /status-domains/{domainId}/route/publish`,
    `GET /status-domains/{domainId}/route`, `POST .../certificate/renew`, `POST .../certificate/rollback`.
  - Typed refusals: `domain_not_verified`, `status_page_inactive`, `acme_solver_unavailable`,
    `renewal_not_due`, `rollback_impossible`, `route_publish_failed` (dependencies
    `ingress-lanes|platform-web-target|status-domain-route-publisher`), plus cross-tenant hidden
    `StatusDomainNotFoundError`/`StatusDomainRootNotFoundError`.
- `apps/api/shared/src/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service.ts`:
  new `source: 'status-page'` route projection for verified active domains on enabled pages with a
  published binding; carries target + `tls: { lane, mode }`; refused/withdrawn/unverified/inactive
  rows produce nothing. Spec extended (24 passed).
- Degraded path: dashboard Host-header → `/status/<slug>` rewrite and per-route Traefik TLS lane
  enforcement live outside owned files; currently route targets the platform web container and the
  global edge TLS mode governs `public-tls`. See §5.

### 2.2 Mesh-gateway edge provider (slot 0379 unused)

- New `apps/api/tier/fleet/src/modules/providers/edge/mesh-gateway/`:
  - `mesh-gateway.edge-provider.ts`: provider id `mesh-gateway`, kind `inbound`,
    `opensInboundPorts: true`, `usesProviderAccount: false`, `servesHttps: true`. Selects active
    members labelled `deployer.edge=gateway` from existing `cluster_nodes` labels (never caller
    node ids), resolves their declared bare IPv4 from `node_network_config`, probes each gateway
    agent + overlay address, publishes wildcard A records with only gateway IPv4s via
    `DnsProviderRegistryService`, converges routes over the overlay, persists snapshot in
    `EdgeStateStore` (`edge.mesh-gateway`), exposes honest health and idempotent teardown
    (removes DNS, re-converges ingress, clears state; keeps state on refusal for retry).
    `ingress()` advertises `:80/:443` (`public`/`public-tls`, `tls:'acme'`) plus
    `publishOnlyOn: { label:'deployer.edge', value:'gateway' }`.
  - `mesh-gateway.ports.ts`, `mesh-gateway.errors.ts`: live ports over fleet DB/roster/DNS/routes;
    all missing dependencies typed `MeshGatewayRefused` (`dependency_missing`, code/dependency/
    reason/manualPath): `gateway_members_missing`, `declared_address_missing`, `agent_unavailable`,
    `overlay_unavailable`, `dns_unavailable`, `dns_records_missing`, `routes_unavailable`,
    `members_unavailable`. Never fake healthy/empty.
  - `mesh-gateway.edge-provider.spec.ts`: 19 tests (selection, A records, publish/health/teardown,
    missing dependencies, adapter context).
- Wiring + shared seam required (§3.6–3.7): provider registration in `providers.module.ts`, and
  the shared `EdgeIngressPlan.publishOnlyOn` + Traefik supervisor gateway-constrained publishing
  service. Until that shared seam lands, ports are advertised but the existing GLOBAL Traefik
  supervisor still publishes on every node.

### 2.3 Heartbeat monitor notification delivery (0380)

- `apps/api/tier/bff/src/modules/monitoring/**`:
  - Replaced unconfigured `HeartbeatNotificationPort` with real `HeartbeatNotificationService`
    (live `NotificationDispatcher` built locally over shared `NotificationRepository` /
    `NotificationControlRepository` / `AlertRuleRepository` / `ChannelAdapterRegistry`, avoiding a
    second shared outbox consumer). `MonitoringModule` wires it + ledger repo + retry lifecycle.
  - Resolves enabled `notification_routes` by platform/project/service scope, event type and
    severity; dispatches `heartbeat.late|down|recovered` through deterministic
    `deliveryEventId(eventId, channelId)`. Persists per-channel ledger rows
    (`pending/delivered/failed/suppressed/not_configured`) with dedupe unique, attempts and
    bounded exponential backoff (`60s·2^(n-1)` cap 30m, max 5) and lease claim (`FOR UPDATE SKIP
    LOCKED`) retry worker. No route/channel → persisted `not_configured` + refused outcome naming
    dependency `notification-route` and manual path.
  - Audited outcome via `PlatformAuditService.recordQuietly` (`heartbeat.notification.outcome`,
    actors `system:heartbeat-evaluator` / `system:heartbeat-ping`; test-send
    `heartbeat.notification.test_sent`).
  - New `HeartbeatNotificationController` over new contract
    `packages/contracts/bff/modules/monitors/heartbeat-notifications.ts`:
    `GET /monitors/{id}/notifications` and `POST /monitors/{id}/notifications/test` (channel id +
    optional idempotency key; deterministic test event id replay; missing/disabled/out-of-scope
    channel `HeartbeatNotificationChannelUnavailableError` dependency `notification-channel`;
    foreign monitor hidden). Both require auth + platform role + one delegated access middleware;
    cross-tenant negative tests included.
  - Specs: rules, ledger repo, dispatcher dedupe/backoff/retry/no-route, evaluator/ping transitions,
    test-send + authz (49 tests in module).

### 2.4 Managed backup destinations (0381)

- Schema `packages/schema/src/global/platform/backup-destination.ts` (`backup_destinations`,
  `backup_schedule_destination_bindings`): org-scoped unique names, kinds `s3|r2|b2|minio|nfs|sftp`,
  `credentials_sealed` write-only `encryptedText`, honest `untested|ok|failed` status and bounded
  credential-free `last_test_reason`, `rowVersion`.
- BFF `apps/api/tier/bff/src/modules/backups/**`: new `BackupDestinationsService`,
  `BackupDestinationRepository`, `BackupDestinationsController` + contract
  `packages/contracts/bff/modules/backups/backup-destinations.ts`:
  `GET/POST /backup-destinations`, `GET/PATCH/DELETE /backup-destinations/{id}`,
  `POST /backup-destinations/{id}/test`, `GET/POST /backups/schedule/destination`. Views never
  include credentials (`hasCredential` only); sealed envelope opened only in internal credential
  reader before adapter call; tenant always from authenticated org, foreign ids 404-hidden; name
  conflicts/stale rowVersion typed; audit `recordQuietly` on create/update/delete/test/binding.
  Scheduler resolves bound destination, probes before `runtime.create`, uploads archive through
  the adapter, records failed run honestly on probe/upload refusal.
- Runtime `apps/api/tier/runtime/src/modules/database/backup-destination/**`: new adapter service/
  controller/rules/types + `node-nfs-fs.port.ts` over runtime contract
  `packages/contracts/runtime/modules/backup-destinations.ts` (`/adapter/test`, `/adapter/upload`).
  S3/R2/B2/MinIO use existing `@deployer/capabilities` SigV4 client; NFS writes through injectable
  fs port (mounted path must exist); SFTP refuses typed naming missing `ssh2 (SFTP transport)` +
  manual `sftp` path. Absent S3 fs/dependency, missing/unmounted NFS, absent SFTP transport →
  persisted `failed` status + `BackupDestinationDependencyMissingError` (`dependency_missing`,
  code `backup_destination_dependency_missing`) + manual path; never fake success. Errors/summaries/
  audit redact credential material.
- Tests: adapter 14, BFF backups 33, schema migration 5; cross-tenant negative tests for reads,
  updates, deletes, tests and schedule binding.
- Runtime controller/provider registration is required in `database.module.ts` (§3.5) and the new
  contract must be added to `runtimeContract`/contract-surface spec (§3.3); BFF `BackupsModule`
  already wires the BFF controller/service/repository.

### 2.5 Live failover traffic switch/relinquish adapter (slot 0382 unused)

- `apps/api/tier/fleet/src/modules/failover-execution/**`:
  - `failover-execution.traffic.ts`: pure weighted/flip/restore planner, endpoint/route types.
  - `failover-traffic.transport.ts`: live `DnsFailoverTrafficTransport` over DNS provider
    registry/adapters, region endpoints from node inventory + `node_network_config`, record
    discovery/create/delete and readback; flip supported, weighted advertises typed unsupported
    refusal (`weighted_traffic_unsupported`); missing provider/account/endpoints/routes → typed
    `FailoverCapabilityRefusal` (`dns_provider_missing`, `region_endpoints_unavailable`,
    `traffic_route_not_found`, `dns_provider_read_failed|write_failed`, etc.).
  - `FailoverSwitchPort.live` is now `GlobalTrafficSwitchPort` (replaces refusing
    `UnavailableGlobalSwitchPort`): `availability` checks transport capability + facts;
    `switchTraffic` preflight-health checks (`switchHealthRefusal`), persists original route
    snapshot, idempotent replay when desired state already applied, readback verify;
    `rollbackTraffic` restores persisted original routes (relinquish path) idempotently and
    verifies; weighted mode works through injectable edge/weighted transport, live DNS honestly
    refuses weighting.
  - Service passes facts/regions into availability preflight, persists switch/verify/rollback
    outputs in step rows + checkpoints + audit; compensation failure still records
    `partial|rollback_failed` honestly. Module imports `ProvidersModule`,
    `CoreReachabilityModule`, `CorePlatformIngressModule`, `MeshNodeModule` and provides
    `FailoverTrafficTransport.live`.
- Tests: `failover-traffic.transport.spec.ts` (live transport over fake registry/inventory/config:
  capability/missing provider/endpoints/flip/idempotent replay/verify/relinquish/health refusal),
  extended service spec (weighted edge switch, DNS flip + replay + rollback, weighted rollback,
  verification-failure compensation restore, preflight refusal, missing dependency refusal,
  existing cross-tenant tests preserved): 36 tests.

## 3. Shared wiring snippets (primary applies)

### 3.1 Schema barrel + table ownership

`packages/schema/src/global/platform/index.ts`:
```ts
export * from './status-domain-routing'
export * from './heartbeat-notification'
export * from './backup-destination'
```

`packages/schema/src/ownership/table-ownership.ts`:
```ts
    // I03 F1: status-page custom-domain routing + certificate metadata history
    status_page_domain_route_bindings: 'bff',
    status_page_domain_certificate_versions: 'bff',
    // I03 F3: heartbeat notification delivery ledger
    heartbeat_notification_deliveries: 'bff',
    // I03 F4: managed backup destinations + schedule binding
    backup_destinations: 'bff',
    backup_schedule_destination_bindings: 'bff',
```

No `packages/schema/src/service/*` change: all new tables are owned by `bff`, matching
`status_page_custom_domains` and `database_connectors`.

### 3.2 BFF contract barrel

`packages/contracts/bff/index.ts`:
```ts
import { backupDestinationsContract } from './modules/backups/backup-destinations'
import { heartbeatNotificationsContract } from './modules/monitors/heartbeat-notifications'
import { statusDomainsRoutingContract } from './modules/status-domains/routing'

// BffContractShape:
    backupDestinations: typeof backupDestinationsContract
    heartbeatNotifications: typeof heartbeatNotificationsContract
    statusDomainsRouting: typeof statusDomainsRoutingContract

// bffContract oc.router({ ... }):
    backupDestinations: backupDestinationsContract,
    heartbeatNotifications: heartbeatNotificationsContract,
    statusDomainsRouting: statusDomainsRoutingContract,

// exports:
export * from './modules/backups/backup-destinations'
export * from './modules/monitors/heartbeat-notifications'
export * from './modules/status-domains/routing'
```

`apps/api/tier/bff/src/orpc/app-contract.ts` and dashboard `app-contract.ts` already export
`bffContract`; no edit there.

### 3.3 Runtime contract + contract surface

`packages/contracts/runtime/index.ts`:
```ts
export * from './modules/backup-destinations'

import { backupDestinationAdapterContract } from './modules/backup-destinations'

// runtimeContract type map:
    backupDestinationAdapters: typeof backupDestinationAdapterContract

// runtimeContract oc.router({ ... }):
    backupDestinationAdapters: backupDestinationAdapterContract,
```

`apps/api/tier/runtime/src/contract-surface.spec.ts`:
```ts
import { backupDestinationAdapterContract } from '@deployer/runtime-contracts/modules/backup-destinations'

// oc.router({ ... }):
    backupDestinationAdapters: backupDestinationAdapterContract,
```

### 3.4 Shared notification event registry

`apps/api/shared/src/core/modules/notifications/events.registry.ts` add:
```ts
{
    type: 'heartbeat.late',
    severity: 'warning',
    recovery: false,
    title: (label) => `Heartbeat monitor late — ${label}`,
    link: ({ aggregateId }) =>
        `/dashboard/monitoring?monitorId=${encodeURIComponent(aggregateId)}`,
    producer: 'live',
},
{
    type: 'heartbeat.down',
    severity: 'critical',
    recovery: false,
    title: (label) => `Heartbeat monitor down — ${label}`,
    link: ({ aggregateId }) =>
        `/dashboard/monitoring?monitorId=${encodeURIComponent(aggregateId)}`,
    producer: 'live',
},
{
    type: 'heartbeat.recovered',
    severity: 'resolved',
    recovery: true,
    title: (label) => `Heartbeat monitor recovered — ${label}`,
    link: ({ aggregateId }) =>
        `/dashboard/monitoring?monitorId=${encodeURIComponent(aggregateId)}`,
    producer: 'live',
},
```
Optional maintenance classification (`maintenance-rules.ts`): add `heartbeat.late`,
`heartbeat.down` to suppressible fault types and `heartbeat.recovered` to recovery types.

### 3.5 Runtime database module registration

`apps/api/tier/runtime/src/modules/database/database.module.ts`:
```ts
import { BackupDestinationAdapterController } from './backup-destination/backup-destination-adapter.controller'
import { BackupDestinationAdapter } from './backup-destination/backup-destination-adapter.service'

// controllers: [ ..., BackupDestinationAdapterController ]
// providers:  [ ..., { provide: BackupDestinationAdapter, useClass: BackupDestinationAdapter.live } ]
```

### 3.6 Fleet providers module: mesh-gateway registration

`apps/api/tier/fleet/src/modules/providers/providers.module.ts`:
```ts
import {
    MeshGatewayEdge,
    MeshGatewayEdgeProvider,
} from './edge/mesh-gateway/mesh-gateway.edge-provider'
import {
    MeshGatewayAgentPort,
    MeshGatewayDnsPort,
    MeshGatewayMembersPort,
    MeshGatewayRoutesPort,
} from './edge/mesh-gateway/mesh-gateway.ports'

const MESH_GATEWAY_EDGE_REGISTRATION = Symbol(
    'MESH_GATEWAY_EDGE_REGISTRATION'
)

// providers:
{ provide: MeshGatewayEdge, useClass: MeshGatewayEdge.live },
{ provide: MeshGatewayMembersPort, useClass: MeshGatewayMembersPort.live },
{
    provide: MeshGatewayAgentPort,
    useFactory: (env: EnvService) => new MeshGatewayAgentPort.live(env),
    inject: [EnvService],
},
{ provide: MeshGatewayDnsPort, useClass: MeshGatewayDnsPort.live },
{ provide: MeshGatewayRoutesPort, useClass: MeshGatewayRoutesPort.live },
{
    provide: MESH_GATEWAY_EDGE_REGISTRATION,
    useFactory: (
        registry: EdgeProviderRegistryShape,
        host: EffectHostShape
    ) => {
        const provider = new MeshGatewayEdgeProvider.live(host)
        Effect.runSync(registry.register(provider))
        return provider
    },
    inject: [EdgeProviderRegistry, EffectHost],
},
```
Needed context already present in `ProvidersModule`: `DatabasePort`/`GlobalDatabaseModule`,
`CoreReachabilityModule`, `CorePlatformIngressModule`, `TraefikCoreModule`, `CoreEdgeModule`,
`EnvModule`. Operators set `deployer.edge=gateway` through existing node label API and declared
IPv4 addresses through existing node network config.

### 3.7 Shared gateway-only port publication seam

`apps/api/shared/src/core/modules/edge/edge-provider.ts`:
```ts
export type EdgeIngressPlan = {
    publishedPorts: readonly EdgePublishedPort[]
    tls: 'edge' | 'acme' | 'none'
    /** When set, only members with this node label may publish the inbound ports. */
    publishOnlyOn?: { readonly label: string; readonly value: string }
}
```
`packages/platform-supervisors/src/traefik/traefik-supervisor.ts`: keep the base GLOBAL Traefik
service without host-published ports when `publishOnlyOn` is set, and publish `edgePorts()` from
a second GLOBAL Swarm service constrained to `node.labels.<label> == <value>`
(`publishMode:'host'`, forwarding to Traefik `public` 8002 / `public-tls` 8443 over the platform
overlay). Until applied, mesh-gateway advertises the ports/selector but publication remains
all-nodes (documented degraded path).

### 3.8 Generated artifacts (primary)

After applying §3.1–3.3: regenerate BFF OpenAPI snapshot/SDK/docs/literal allowlist/protocol
artifacts, and run scoped workspace checks.

## 4. Validation actually run

Targeted specs only (sequential per workspace; no tsc/lint/root build/install):
- `cd packages/schema && bun --bun vitest run src/global/platform/status-domain-routing-migration.spec.ts src/global/platform/heartbeat-notification-migration.spec.ts src/global/platform/backup-destination-migration.spec.ts` → 3 files, **13 passed**.
- `cd packages/contracts/bff && bun --bun vitest run modules/monitors/heartbeat-notifications.spec.ts` → 1 file, **3 passed**.
- `cd apps/api/shared && bun --bun vitest run src/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service.spec.ts` → 1 file, **24 passed**.
- `cd apps/api/tier/runtime && bun --bun vitest run src/modules/database/backup-destination/backup-destination-adapter.service.spec.ts` → 1 file, **14 passed**.
- `cd apps/api/tier/fleet && bun --bun vitest run src/modules/failover-execution/failover-execution.service.spec.ts src/modules/failover-execution/failover-traffic.transport.spec.ts src/modules/failover-execution/controllers/failover-execution.controller.spec.ts src/modules/providers/edge/mesh-gateway/mesh-gateway.edge-provider.spec.ts` → 4 files, **55 passed**.
- `cd apps/api/tier/bff && bun --bun vitest run src/modules/status-domains src/modules/monitoring src/modules/backups` → 20 files, **163 passed**.

Earlier worker runs (before follow-up selector test): mesh-gateway spec 19 passed; status-domains
61 + shared 24 + schema migration/global spec 9; monitoring module 49 + schema 3 + contract 3;
backups runtime 14 + BFF 33 + schema 5; failover 36. `bun fmt` run on all touched TS files.

## 5. Blockers, degraded paths and follow-ups

- All shared wiring in §3.1–3.7 must be applied by the primary before workspace gates.
- **Mesh-gateway gateway-only `:80/:443`**: requires §3.7 shared supervisor change; current
  provider publishes DNS/routes/health/teardown for gateways and advertises `publishOnlyOn`.
- **Status host routing**: route source/TLS-lane binding and route publication are real; dashboard
  Host-header → `/status/<slug>` rewrite and per-route `tls` consumption in
  `TraefikIngressConfigService`/`buildLaneTraefikConfig` live outside owned files (follow-up).
  ACME pending orders still rely on fleet `resume` (existing adapter behavior unchanged).
- **Backup destinations**: runtime adapter controller/service needs §3.3/§3.5 wiring; SFTP
  adapter refuses typed naming missing `ssh2`; NFS requires a mounted path; weighted failover over
  live DNS refuses typed (weighted works via injectable edge/weighted transport).
- **Managed-database schedule** destination id (outside owned BFF `backups` module) not wired;
  platform schedule singleton binding is implemented.
