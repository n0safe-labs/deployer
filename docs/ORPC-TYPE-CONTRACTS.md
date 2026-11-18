# ORPC Type Contracts

## Docker contracts (domain-structured, entity-first)

### Added: 2026-04-02

Docker contracts in `packages/contracts/api/modules/docker` are organized by domain:

- `containers/`
- `images/`
- `networks/`
- `volumes/`
- `registries/`
- `stacks/`
- `runtime/`
- `security/`
- `index.ts` (router aggregator + re-exports)

### Contract design rule

For list-style contracts, schemas are derived from canonical top-level entity schemas in `@deployer/contracts-entities` and reduced per use-case via schema derivation (for example `entitySchema.omit({ relations: true })`) rather than redefining ad-hoc contract-only entities.

### Router shape

`packages/contracts/api/modules/docker/index.ts` is now a nested domain router (`containers`, `images`, `networks`, `volumes`, `registries`, `stacks`, `runtime`) with entity-first subgroups for runtime actions, streams, filesystem, and terminal operations.

## Docker container realtime extensions

### Added: 2026-04-03

`containers.ts` now exposes container detail runtime contracts for modal-level tooling:

- Realtime logs: `streamContainerLogs`
- Process list + realtime updates: `listContainerProcesses`, `streamContainerProcesses`
- Process-scoped logs stream: `streamContainerProcessLogs`
- Filesystem operations: `listContainerFiles`, `readContainerFile`, `writeContainerFile`, `deleteContainerPath`, `renameContainerPath`, `createContainerDirectory`
- Bidirectional terminal session APIs: `openContainerTerminalSession`, `streamContainerTerminalSession`, `sendContainerTerminalInput`, `closeContainerTerminalSession`

These contracts are added via the domain router in `modules/docker/index.ts` and keep the same entity-first approach by reusing canonical schemas from `@deployer/contracts-entities` (`dockerContainerLogEntrySchema`, `dockerContainerProcessEntrySchema`, `dockerFileEntrySchema`, `dockerTerminalProfileSchema`).

## Docker container lifecycle mutation contract

### Added: 2026-04-05

`containers.ts` now exposes `runContainerAction` (`POST /docker/containers/runtime/action`) for real operator lifecycle actions:

- `start`
- `stop`
- `restart`
- `pause`
- `unpause`
- `kill`
- `remove`

The contract is wired through `modules/docker/index.ts` and intended for page/modal quick-actions so the web UI executes real runtime mutations instead of queue/simulation placeholders.

## Docker managed vs orphan ownership filters

### Added: 2026-04-06

`containers.ts` list contracts now expose ownership-aware filtering and fields on docker container entities:

- `managedBy` (`deployment_service` | `orphan`)
- `managedDeploymentId`
- `managedServiceId`
- `managedProjectId`

This supports runtime inventory segmentation between deployment/service-managed containers and normal unmanaged/orphan containers while preserving backward compatibility on existing list endpoints (`/docker/containers`, `/docker/containers/linked`).

## Docker server-side grouped container inventory

### Added: 2026-04-06

`containers.ts` now exposes `listContainersGrouped` (`GET /docker/containers/grouped`) so the API handles runtime dedup/grouping semantics:

- shared-socket mirrored duplicates are deduped by real `container.id`
- only true deployment replicas are returned as grouped multi-instance entries
- non-replica/orphan containers remain single-container entries
- diagnostics include shared-daemon detection across mesh nodes (`hasSharedDaemonAcrossNodes`, `sharedDaemonGroups[]`)

The response is a discriminated union list:

- `kind: "single"` with a single `container`
- `kind: "replica_group"` with `containers[]`

This keeps the existing `listContainers` endpoint backward-compatible for other consumers while allowing container inventory UIs to render server-normalized grouping logic.

## Docker image security scan stream contract

### Added: 2026-04-08

The Docker contracts now expose image scan streaming as a domain-first contract key
`docker.images.security.scanning.stream` (`GET /docker/images/security/scanning/stream`) so the UI can follow an active scan in real time.

The stream emits canonical entity events (`dockerImageSecurityScanEventSchema`) with:

- lifecycle stages (`queued`, `pulling-scanner`, `scanning`, `parsing`, `merging`, `completed`, `error`)
- live scanner log lines (`type: "log"`) for Trivy, Grype, and Dive
- per-scanner result snapshots (`scannerResult`) and final merged payload (`scanSummary`, `vulnerabilities`)

This contract is defined in `modules/docker/security/scanning/images/stream.ts`, registered under the nested Docker router in `modules/docker/index.ts`, and consumed by web hooks for live security panels.

### Updated: 2026-04-16

The stream query now supports cache-aware execution controls:

- `forceScan?: boolean` — bypass persisted DB cache and execute scanners immediately.
- `maxCacheAgeMs?: number` — maximum accepted cache age (based on DB `lastUpdated`/`scannedAt`) before re-running scanners.

This enables UI and automation flows to avoid re-running expensive scans on every subscription while keeping a deterministic way to force refresh.

## Service contracts (domain-structured, entity-first)

### Added: 2026-04-08

`packages/contracts/api/modules/service/index.ts` now exposes a nested service router with explicit domain groups:

- `service.crud.{list,findById,create,update,delete}`
- `service.lifecycle.toggleActive`
- `service.dependencies.{list,add,remove}`
- `service.streams.query`

This migration keeps existing contract operation files (`list.ts`, `crud.ts`, `stream.ts`) while normalizing consumer access to domain-structured keys in both API controller bindings and web domain endpoints/hooks.

## Contract router architecture normalization

### Added: 2026-04-15

All ORPC module router prefixes are now owned by dedicated `index.ts` router files (no `.prefix(...)` outside `index.ts`), and root composition was simplified to consume module contracts directly.

Key updates:

- `packages/contracts/api/index.ts`
	- `core` and `organization` routing moved from inline composition to dedicated module contracts.
- `packages/contracts/api/modules/core/index.ts`
	- New `coreContract` (`/core`) composes mesh/fleet contracts.
- `packages/contracts/api/modules/organization/index.ts`
	- New `organizationContract` (`/organization`) composes `organizationAdminContract`.
- `packages/contracts/api/modules/organization/admin/index.ts`
	- New admin router (`/admin`) for organization admin endpoints.

Collision fixes completed as part of this normalization:

- `organization.admin.listMembers` now uses `/members` to avoid collision with `listAll`.
- `deployment.streamsList` moved to `/streams`.
- `deployment.streamFindById` moved to `/streams/{id}`.

Validation status:

- Full app contract metadata scan reports `duplicates=0` across method/path pairs.
- `@deployer/contracts-entities` type-check passes.
- Focused API tests for impacted modules pass (`docker`, `organization`, `deployment`).

## DNS records & provider tokens (Wave-2 C3)

### Added: 2026-10-25

`packages/contracts/fleet/modules/providers/dns`:

- `providers.dns.cloudflare.updateRecord` — `PATCH /dns/cloudflare/{providerId}/zones/{zoneId}/records/{id}`.
  Body reuses the create schema (A/AAAA/CNAME/TXT); the service refuses a type change, so editing an
  MX/SRV/CAA record is impossible rather than silently rewriting it as an A record.
- `providers.dns.replaceToken` — `POST /dns/providers/{id}/token`, body `{ apiToken }`. The token is verified
  before the row is written, so a rejected token leaves the stored one in place.
- Both are registered on `dnsProvidersContract` (the router), not only on the aggregated
  `dnsProviderAppContract` map — the map is a type convenience and does not expose procedures.

## Invitations and API keys (Wave-1 19)

### Added: 2026-11-18

`packages/contracts/identity/modules/invitation` — the ledger (`AUTH-065`):

- `invitation.create` — `POST /invitations`, body `{ email, role }`. The answer is the ONLY place a raw token
  appears (`token`); the row stores its SHA-256 digest.
- `invitation.list` — `GET /invitations`, answer `{ data: Invitation[] }` with status derived from timestamps
  (`pending|used|expired|revoked`). There is no `token` field by construction.
- `invitation.revoke` — `DELETE /invitations/{id}`, answer `{ revoked: true }`.
- `invitation.accept` — `POST /invitations/accept`, public: the hashed, single-use, expiring token is the credential.

`packages/contracts/identity/modules/api-key` — the account's own keys (`AUTH-021`):

- `apiKey.create` — `POST /api-keys`, body `{ name, role, expiresInDays }`. Minted SERVER-SIDE so the capability
  ceiling (`role`, ranked below the caller's own) and the operator-chosen expiry are written by the API, not the
  browser; the answer carries the raw `key` once.
- `apiKey.list` — `GET /api-keys`, answer `{ data: ApiKey[] }`; never the secret.
- `apiKey.revoke` — `DELETE /api-keys/{id}`, answer `{ revoked: true }`.

Both namespaces are mounted on `identityContract`, added to both service-surface lists, and delegated by the BFF
(`scripts/gen-bff-delegation.py`).

## Incidents and the deployment health probe (Wave-1 29)

### Added: 2026-11-18

`packages/contracts/bff/modules/incident` — the incident read model (`35`), a BFF screen contract:

- `incident.list` — `GET /bff/incidents?state=&severity=&serviceId=&since=&limit=&offset=`. One row per
  OUTAGE, not per delivery campaign: the notification table stores one `notification_incidents` row per
  (channel, resource), and the read model folds them into one incident per resource generation.
- `incident.get` — `GET /bff/incidents/{incidentId}`. Header + correlated timeline
  (`{at, kind, title, detail, href, tone, runId?}` with `kind ∈ alert|deploy|rollback|note|recovery`),
  delivery history and the LAST recorded health verdict. `incidentId` is
  `<aggregateType>:<aggregateId>@<openedAt epoch ms>`; it is derived, never stored.
- `incident.ack` / `incident.note` / `incident.close` — `POST /bff/incidents/{id}/{ack|note|close}`.
  `ack` and `note` append audit rows (`incident-ack`, `incident-note`) with the actor and the server
  timestamp; `close` resolves the generation's `notification_incidents` rows (which is what stops the
  paging) and records `incident-close`. Closing an already-closed generation writes nothing.
- `incident.verify` — `POST /bff/incidents/{id}/verify`. Counts the service's running replicas and
  re-probes the closing deployment's recorded URL server-side. `verified` requires BOTH; the tone
  `recovered` is never derived from a deployment status alone.

`packages/contracts/runtime/modules/deployment/crud` — `deployment.probeHealth`
(`POST /deployments/{id}/probe-health`). Re-probes the recorded `healthCheckUrl` through
`EgressService`'s user-supplied policy (public targets by default in production, private LAN only with
`DEPLOYER_ALLOW_PRIVATE_PROBES`, loopback/link-local/cloud-metadata never; 5 s budget), answers
`{url, ok, statusCode, checkedAt, error, refused}` and stores the result in `deployments.metadata.healthProbe`
(no migration: the column already exists). Delegated to `runtime` by `scripts/gen-bff-delegation.py`.

Note: `incident-note` / `incident-ack` / `incident-close` are readable through `audit.list` today (its
`action` filter is a string); adding them to `AUTH_AUDIT_ACTIONS` / `PLATFORM_AUDIT_ACTIONS` is the
identity package's change.
