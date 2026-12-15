# F03 — Certificate and TLS lifecycle (integration)

Bundle F03 of the F-wave roadmap (`docs/feature-wave/F00-roadmap.md`): three features —
custom certificate upload/rotate/assign/revoke with sealed key, versions and atomic lane
apply; persisted ACME/auto-renew + TLS policy settings applied to Traefik; and wildcard
DNS-01 issuance with renewal attempt history and a one-shot reachability checklist.

Workers ran on disjoint paths. This doc is the delta the primary must wire: shared-file
snippets that were NOT applied, tables/slots claimed, degraded paths, and the commands the
manager actually ran. Nothing was committed or pushed.

## Slots and tables claimed

- Migration `0245` — `packages/schema/migrations/global/20261216000600_0245_tls_certificates/migration.sql`
    - `tls_certificate_versions` (`packages/schema/src/global/project/domain.ts`: `tlsCertificateVersions`)
    - `tls_certificate_assignments` (`tlsCertificateAssignments`)
- Migration `0246` — `packages/schema/migrations/global/20261216000700_0246_tls_settings/migration.sql`
    - `tls_settings` (`tlsSettings`)
- Migration `0247` — `packages/schema/migrations/global/20261216000800_0247_certificate_renewal_attempts/migration.sql`
    - `certificate_renewal_attempts` (`certificateRenewalAttempts`)

All four tables are owned by **fleet** (the fleet tier is the only writer; the BFF reads
only through the fleet contract). SQL is idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`,
constraints inside the table definitions, partial unique indexes for `status = 'active'`
per host and `status = 'running'` per renewal host). Private keys and the ACME account key
use the existing `encryptedText` codec; public views never select or return them.

## What is real

### 1. Custom certificate upload/rotate/assign/revoke

- PEM parsing/validation in `apps/api/shared/src/core/modules/domain/certificates/certificate-pem.ts`:
  chain parsing with `node:crypto` `X509Certificate`, SHA-256 fingerprint/serial/issuer/
  subject/validity/SAN extraction, wildcard-aware host coverage, private-key match check,
  host normalisation, expired-certificate refusal.
- Persistence in `custom-certificate.service.ts`: immutable version rows per host
  (`version` increments; previous active row becomes `superseded`), active partial unique
  index, sealed private key, upsert assignment per hostname (unique), revoke marks the row
  `revoked` with reason/time and deletes its assignments inside a transaction, renewal
  candidate query for auto-renew. Domain failures are typed
  (`TlsCertificateInvalid`, `TlsCertificateNotFound`, `TlsCertificateConflict`).
- Fleet procedures (contract in `packages/contracts/fleet/modules/reachability/contracts.ts`,
  controller `reachability/controllers/custom-certificates.controller.ts`):
  `listTlsCertificates`, `uploadTlsCertificate`, `assignTlsCertificate`,
  `revokeTlsCertificate`, `listTlsCertificateAssignments`. Each declares exactly one access
  middleware (`accessRequired(Edge.can('read'|'manage'))`; writes also require an admin
  role). BFF forwards through `NetworkController`/`NetworkWriteService`/`NetworkReadService`
  with `accessDelegated` and records platform audit entries (`network-tls-audit.ts`) on
  every mutation; no certificate/key material enters audit summaries or metadata.
- Lane apply: `TlsLaneConfigService` (`apps/api/shared/src/core/modules/platform-ingress/services/tls-lane-config/tls-lane-config.service.ts`)
  reads active assignments joined to active certificate versions, writes `.crt`/`.key`
  files atomically (temp + rename, key mode 0600, manifest + stale-file cleanup) into
  `TRAEFIK_CONFIG_BASE_PATH`, and returns container file refs under `/config/...`.
  Mutation endpoints call `apply()` after the DB write and return `applied`
  (`written`, `certificateCount`, `detail`); a missing shared volume is a typed
  `FleetUpstreamFailed` naming `TRAEFIK_CONFIG_BASE_PATH` (no fake success).

### 2. ACME/auto-renew + TLS policy settings

- `TlsSettingsService` (`.../services/tls-policy/tls-settings.service.ts`): singleton
  `tls_settings` row read/write with compare-and-set `rowVersion` (0 when absent),
  validation (`isUsableAcmeEmail`, HTTPS `caDirectoryUrl`, cipher suite grammar, HSTS
  range, renew-before 1..90, DNS-01 requires a DNS provider id), and sealed ACME account
  material (`acmeAccount`/`saveAcmeAccount`, never in the settings view).
- `tls-policy.ts`: pure validation + `applyTlsPolicyToLaneConfig` — HTTPS redirect
  middleware attached to plain `public` routers, HSTS headers middleware attached to
  TLS/public-tls routers, `tls.options.default.minVersion` (`VersionTLS12`/`VersionTLS13`)
  and optional `cipherSuites`, uploaded certificate file refs in `tls.certificates`.
  `buildAcmeResolverArgs` builds static resolver flags (`.email`, `.caserver` lowercase,
  `.storage`, `dnschallenge.provider` or `httpchallenge.entrypoint`) or refuses with a
  reason naming the missing dependency.
- `TlsSettingsController` implements `getTlsSettings` / `updateTlsSettings`
  (`accessRequired(Edge.can('read'|'manage'))`), maps conflict/invalid/apply failures to
  fleet errors and returns `{ settings, applied }`. BFF exposes `tlsSettings`,
  `updateTlsSettings` (+ audit).
- Real lane config writer: `TlsLaneConfigService.applyToLaneConfig(config)` loads settings
    - active certificate material and returns the merged dynamic config. **Wiring snippet
      below is required in the shared Traefik ingress config service** (primary-owned file).

### 3. Wildcard DNS-01 issuance, attempt history, one-shot checklist

- `acme-csr.ts`: EC P-256 key/JWK/thumbprint, DNS-01 key-authorization digest, DER
  PKCS#10 CSR builder (SAN extension, ECDSA SHA-256) and DER→P1363 ES256 JWS signing.
- `acme-client.ts`: RFC 8555 ACME v2 client over injectable `fetch`: directory, account
  create/reuse (`termsOfServiceAgreed`, mailto contact), order, authorization/challenge,
  finalize, certificate download, POST-as-GET, nonce cache, one `badNonce` retry, typed
  `AcmeProtocolError` with step/status/type/detail.
- `certificate-reachability-checklist.ts`: five checks — ACME contact email, live CA
  directory probe, DNS provider account/zone (`DnsProviderRegistryService` reused; optional
  temporary TXT create/read/delete probe for the one-shot endpoint), DNS-01 challenge
  selection, Traefik certificate volume writability via `TlsLaneConfigService.status()`.
  Never throws: each item is `ok`/`failed`/`notChecked` with a dependency name; `ready`
  requires all five `ok`.
- `certificate-issuance.service.ts`: persists a `running` attempt before touching external
  dependencies (partial unique running-host guard → `FleetConflict`), runs the checklist,
  records `refused` attempts with failure code + checklist snapshot and fails with typed
  `CertificateIssuanceRefused` (`dependency_missing`, naming CA/DNS/challenge/Traefik),
  performs real ACME account/order/DNS-01 TXT create → wait via `resolveTxt` → challenge →
  poll authz → CSR/finalize → poll order → download chain, always deletes temporary TXT
  records, stores the ACME certificate as a new sealed version + assignments via
  `CustomCertificateService`, calls `TlsLaneConfigService.apply()` and only then marks the
  attempt `succeeded`. Runtime CA/DNS/store/Traefik failures persist `failed` with the
  failure code and throw the same typed refusal. Never fabricates an issuance.
- Attempt history: `certificate_renewal_attempts` + repository (`start`, `finish`, `list`,
  `failStale`); endpoints `listCertificateRenewalAttempts`, `checkCertificateReachability`,
  `issueCertificate` in `certificate-issuance.controller.ts` (one access middleware each).
- Auto-renew: `certificate-renewal.sweep.ts` runs on `EffectHost` every 6h after a 30s
  startup delay, gated by `acmeAutoRenewEnabled`, uses `renewBeforeDays` (default 30, same
  window as `CERTIFICATE_EXPIRING_WINDOW_MS`), clears abandoned `running` attempts after
  15m, renews active `acme` versions sequentially per host with trigger `auto`. Existing
  `CertificateInventoryService` probing/expiry-alert sweep remains in place for verified
  project domains.

### Dashboard

`/network/certificates` keeps the probed inventory/filter/probe and now adds, all backed by
real ORPC hooks and the domain mutation trio (no polling):
managed certificate versions/history with upload-or-rotate, assign and revoke sheets;
assignments list; TLS/ACME settings read + edit sheet (email/CA/directory/challenge/DNS
provider/auto-renew/renew-before/ciphers/HSTS/redirect, CAS `rowVersion`); one-shot
reachability checklist, issue/renew wildcard action with typed error alert, and renewal
attempt history. New UI copy lives in `apps/dashboard/src/domains/certificates/copy.ts`
(referenced from TSX; no raw JSX literals in new `.tsx`).

## Shared-file integration snippets (NOT applied — primary-owned)

### 1. `packages/schema/src/ownership/table-ownership.ts`

Add under `TABLE_OWNERSHIP` (near the fleet/traefik entries):

```ts
    // F03: TLS certificate lifecycle — versions/assignments, singleton TLS settings,
    // ACME renewal-attempt ledger. Fleet is sole writer; BFF reads via contract.
    tls_certificate_versions: 'fleet',
    tls_certificate_assignments: 'fleet',
    tls_settings: 'fleet',
    certificate_renewal_attempts: 'fleet',
```

No `SHARED_TABLES` entry is needed (single writer and reader).

### 2. `packages/schema/src/service/fleet/index.ts`

`service-barrels.spec.ts` requires every fleet-owned table to be exported from the fleet
barrel (and nowhere else):

```ts
export {
    certificateRenewalAttempts,
    tlsCertificateAssignments,
    tlsCertificateVersions,
    tlsSettings,
} from '../../global/project/domain'
```

### 3. `packages/contracts/fleet/modules/reachability/index.ts`

The `reachabilityContract` object already flows through `packages/contracts/fleet/index.ts`
without edits. To expose the new named schemas/types/contract constants from the package
barrel:

```ts
export {
    listTlsCertificatesContract,
    uploadTlsCertificateContract,
    assignTlsCertificateContract,
    revokeTlsCertificateContract,
    listTlsCertificateAssignmentsContract,
    getTlsSettingsContract,
    updateTlsSettingsContract,
    checkCertificateReachabilityContract,
    issueCertificateContract,
    listCertificateRenewalAttemptsContract,
    tlsCertificateSchema,
    tlsCertificateAssignmentSchema,
    tlsLaneApplyResultSchema,
    tlsPolicySchema,
    acmeSettingsSchema,
    tlsSettingsSchema,
    tlsSettingsUpdateInputSchema,
    tlsSettingsUpdateResultSchema,
    tlsCertificateUploadInputSchema,
    tlsCertificateAssignInputSchema,
    tlsCertificateRevokeInputSchema,
    tlsCertificateUploadResultSchema,
    tlsCertificateRevokeResultSchema,
    tlsCertificatesOutputSchema,
    tlsCertificateAssignmentsOutputSchema,
    certificateReachabilityCheckItemSchema,
    certificateReachabilityCheckSchema,
    certificateRenewalAttemptSchema,
    issueCertificateInputSchema,
    issueCertificateOutputSchema,
    checkCertificateReachabilityInputSchema,
    listCertificateRenewalAttemptsQuerySchema,
    certificateRenewalAttemptsOutputSchema,
} from './contracts'
export type {
    TlsCertificate,
    TlsCertificateAssignment,
    TlsLaneApplyResult,
    TlsPolicy,
    AcmeSettings,
    TlsSettings,
    TlsSettingsUpdateInput,
    TlsSettingsUpdateResult,
    TlsCertificateUploadInput,
    TlsCertificateAssignInput,
    TlsCertificateRevokeInput,
    TlsCertificateUploadResult,
    TlsCertificateRevokeResult,
    TlsCertificatesOutput,
    TlsCertificateAssignmentsOutput,
    CertificateReachabilityCheckItem,
    CertificateReachabilityCheck,
    CertificateRenewalAttempt,
    IssueCertificateInput,
    IssueCertificateOutput,
    CheckCertificateReachabilityInput,
    ListCertificateRenewalAttemptsQuery,
    CertificateRenewalAttemptsOutput,
} from './contracts'
```

BFF contract additions in `packages/contracts/bff/modules/edge/network.ts` need no
barrel/package.json edits (`packages/contracts/bff/index.ts` re-exports the module and its
`network` router object is the same object).

### 4. `apps/api/shared/src/core/modules/domain/errors/index.ts` (optional convenience re-export)

```ts
export {
    TlsCertificateInvalid,
    TlsCertificateNotFound,
    TlsCertificateConflict,
} from './tls-certificate-errors'
```

### 5. Shared Traefik ingress config — real lane writer wiring

File: `apps/api/shared/src/core/modules/traefik/services/traefik-ingress-config/traefik-ingress-config.service.ts`.

**Apply AFTER `mergePublishedIngress`** (its output currently copies only `http`, so applying
to `staticConfig` before the merge would lose the `tls` section and skip published routers).
Add `Option` to the existing effect import and import the service:

```ts
import { Context, Effect, Option } from 'effect'

import { TlsLaneConfigService } from '../../../platform-ingress/services/tls-lane-config/tls-lane-config.service'
```

Replace the final `return merged.config` (after the warnings loop) with:

```ts
const tlsLane = yield * Effect.serviceOption(TlsLaneConfigService)
if (Option.isNone(tlsLane)) return merged.config
return (
    yield *
    tlsLane.value
        .applyToLaneConfig(merged.config)
        .pipe(
            Effect.catch((error) =>
                Effect.logWarning(
                    `TLS lane config unavailable; serving base ingress (${error.publicMessage()})`
                ).pipe(Effect.as(merged.config))
            )
        )
)
```

`Effect.serviceOption` keeps the existing `traefik-ingress-config.service.spec.ts` (which
does not provide the tag) passing. Once wired, HTTP-provider (swarm) and file-provider
(compose, via `ManagedIngressConfigPublisher`) both serve the TLS policy, custom
certificate refs and policy middlewares.

### 6. Traefik supervisor persisted ACME resolver wiring

Traefik's ACME resolver flags are static; dynamic config cannot set them. Persisted
settings already drive the platform's own ACME issuer and the dynamic TLS policy. To also
drive Traefik's built-in resolver from `tls_settings`:

`packages/platform-supervisors/src/traefik/traefik-supervisor.ts`:

- add `readonly acmeArgs?: () => Effect.Effect<readonly string[] | null>` to `TraefikConfig`;
- create `const acmeArgsRef = Ref.makeUnsafe<readonly string[] | null>(null)`;
- in `reload`, after setting lanes/plan:
    ```ts
    if (config.acmeArgs !== undefined)
        yield * Ref.set(acmeArgsRef, yield * config.acmeArgs())
    ```
- in `buildSpec`, keep the `publicTls` entrypoint/redirect args, and replace the resolver
  `email`/`storage`/`httpchallenge`/`dnschallenge` lines with:
    ```ts
    ...(acme === null
        ? []
        : (Ref.getUnsafe(acmeArgsRef) ?? [
              // existing inline email/storage/challenge args as fallback
          ])),
    ```

`apps/api/shared/src/core/modules/supervisors/platform/traefik/traefik.supervisor.ts`:

- add optional `readonly tlsSettings?: Pick<TlsSettingsServiceShape, 'read'>` to
  `TraefikSupervisorDeps` (destructure it);
- import `buildAcmeResolverArgs` from
  `../../../platform-ingress/services/tls-policy/tls-policy` and
  `TRAEFIK_ACME_STORAGE_PATH` from `@deployer/platform-supervisors`;
- pass to `makeTraefikSupervisor`:
    ```ts
    acmeArgs: Effect.gen(function* () {
        if (tlsSettings === undefined) return null
        const view = yield* tlsSettings
            .read()
            .pipe(Effect.catch(() => Effect.succeed(null)))
        if (view === null) return null
        const built = buildAcmeResolverArgs({
            settings: view.acme,
            resolverName: TRAEFIK_ACME_RESOLVER,
            storagePath: TRAEFIK_ACME_STORAGE_PATH,
            dnsProviderType:
                process.env.DEPLOYER_TRAEFIK_ACME_DNS_PROVIDER
                    ?.trim()
                    .toLowerCase() || null,
        })
        if (!built.ok) {
            yield* Effect.logWarning(
                `Persisted ACME settings not applied to Traefik: ${built.reason}`
            )
            return null
        }
        return built.args
    }),
    ```
- composition root `apps/api/shared/src/core/modules/supervisors/platform/platform-supervisors.module.ts`:
  inject `TlsSettingsService` (from `@deployer/shared/core/modules/platform-ingress/services/tls-policy/tls-settings.service`)
  and pass `tlsSettings` into `makeTraefikRegistration({...})`.

Degraded note: persisted DNS-01 settings store `dnsProviderId`, not provider credentials;
Traefik's own DNS-01 still needs the provider type/token env (`DEPLOYER_TRAEFIK_ACME_DNS_PROVIDER`,
`CF_DNS_API_TOKEN`) unless the primary also resolves provider credentials into the
supervisor. The platform's own ACME issuer (`issueCertificate`/sweep) uses the stored DNS
provider account directly through `DnsProviderRegistryService`.

### 7. Dashboard i18n allowlist cleanup

Remove these three now-removed copy entries for
`apps/dashboard/src/app/(app)/network/certificates/page.tsx` from
`apps/dashboard/src/i18n/messages/literal-allowlist.ts`:

- `Inventory only`
- `Certificate management is not available yet`
- `Uploading a custom certificate, switching a domain to automatic certificates, the auto-renew setting, the TLS policy and the ACME resolver have no backend procedure yet. This page reports what the fleet probed; it does not change it.`

New user-facing copy is centralised in
`apps/dashboard/src/domains/certificates/copy.ts` (coverage spec scans TSX literals); migrate
it to `en.ts`/`de.ts` keys later if desired.

## Degraded paths / limits

- **Traefik shared certificate volume**: custom certificate files are written to
  `TRAEFIK_CONFIG_BASE_PATH`; Traefik must see that directory at `/config`. Compose already
  mounts the shared config volume at `/config`; the swarm HTTP-provider Traefik currently
  mounts only `/acme`. Without a shared mount, upload/rotate/revoke still persist the DB
  state but `apply` returns a typed failure naming `TRAEFIK_CONFIG_BASE_PATH`; issuance
  checklist marks `traefik` failed and `issueCertificate` refuses with
  `CertificateIssuanceRefused` code `traefik_unavailable` before touching the CA. Manual
  path: mount the shared config volume at `/config` in the swarm supervisor task (or wait
  for the shared-volume wiring) and retry apply/save.
- **Platform ACME issuer**: real RFC 8555 DNS-01 only. `issueCertificate` refuses with
  `challenge_unavailable` naming `ACME challenge (dns-01)` when settings select `http-01`;
  `http-01` is still valid for Traefik's built-in resolver once snippet 6 is wired. DNS-01
  needs a configured provider account that owns the zone; failures persist `refused`/`failed`
  attempts and return typed `CertificateIssuanceRefused` with dependency + attempt id.
- **Auto-renew sweep** starts 30s after boot and runs every 6h; concurrent renewal for one
  host is guarded by the partial unique running-attempt index and returns `FleetConflict`.
- **Existing inventory**: the probed `domain_certificates` inventory and its daily
  `certificate.expiring`/`expired`/`renewed` outbox alerts stay unchanged; managed
  certificate expiry (ACME source) is evaluated by the renewal sweep against the same
  default 30-day window (`CERTIFICATE_EXPIRING_WINDOW_MS`).
- **Supervisor static ACME args**: until snippet 6 is applied, Traefik's resolver uses its
  existing env-derived email/challenge; persisted ACME settings still configure the
  platform issuer and checklist.

## Files changed

Schema/contracts:

- `packages/schema/src/global/project/domain.ts`
- `packages/schema/migrations/global/20261216000600_0245_tls_certificates/migration.sql`
- `packages/schema/migrations/global/20261216000700_0246_tls_settings/migration.sql`
- `packages/schema/migrations/global/20261216000800_0247_certificate_renewal_attempts/migration.sql`
- `packages/contracts/fleet/modules/reachability/contracts.ts`
- `packages/contracts/bff/modules/edge/network.ts`

Shared core (new + modified):

- `apps/api/shared/src/core/modules/domain/domain.module.ts`
- `apps/api/shared/src/core/modules/domain/errors/tls-certificate-errors.ts`
- `apps/api/shared/src/core/modules/domain/certificates/certificate-pem.ts` (+ `.spec.ts`)
- `apps/api/shared/src/core/modules/domain/certificates/custom-certificate.service.ts` (+ `.spec.ts`)
- `apps/api/shared/src/core/modules/platform-ingress/platform-ingress.module.ts`
- `apps/api/shared/src/core/modules/platform-ingress/platform-ingress.errors.ts`
- `apps/api/shared/src/core/modules/platform-ingress/services/lane-traefik-config/lane-traefik-config.ts`
- `apps/api/shared/src/core/modules/platform-ingress/services/tls-policy/tls-policy.ts` (+ `.spec.ts`)
- `apps/api/shared/src/core/modules/platform-ingress/services/tls-policy/tls-settings.service.ts` (+ `.spec.ts`)
- `apps/api/shared/src/core/modules/platform-ingress/services/tls-lane-config/tls-lane-config.service.ts` (+ `.spec.ts`)

Fleet:

- `apps/api/tier/fleet/src/modules/reachability/reachability.errors.ts`
- `apps/api/tier/fleet/src/modules/reachability/reachability.module.ts`
- `apps/api/tier/fleet/src/modules/reachability/controllers/custom-certificates.controller.ts`
- `apps/api/tier/fleet/src/modules/reachability/controllers/tls-settings.controller.ts`
- `apps/api/tier/fleet/src/modules/reachability/controllers/certificate-issuance.controller.ts`
- `apps/api/tier/fleet/src/modules/reachability/services/certificate-issuance/`:
  `acme-csr.ts`, `acme-client.ts`, `certificate-reachability-checklist.ts`,
  `certificate-renewal-attempt.repository.ts`, `certificate-issuance.service.ts`,
  `certificate-renewal.sweep.ts` + specs for each.

BFF:

- `apps/api/tier/bff/src/modules/network/controllers/network.controller.ts`
- `apps/api/tier/bff/src/modules/network/services/network-read.service.ts`
- `apps/api/tier/bff/src/modules/network/services/network-write.service.ts`
- `apps/api/tier/bff/src/modules/network/network-mappers.ts`
- `apps/api/tier/bff/src/modules/network/network-tls-audit.ts`
- `apps/api/tier/bff/src/modules/network/network-tls.spec.ts`

Dashboard:

- `apps/dashboard/src/domains/certificates/endpoints.ts`
- `apps/dashboard/src/domains/certificates/hooks.ts`
- `apps/dashboard/src/domains/certificates/invalidations.ts`
- `apps/dashboard/src/domains/certificates/copy.ts`
- `apps/dashboard/src/domains/certificates/models/management.ts` (+ `.spec.ts`)
- `apps/dashboard/src/app/(app)/network/certificates/page.tsx`
- `apps/dashboard/src/app/(app)/network/certificates/_components/managed/*`
- `apps/dashboard/src/app/(app)/network/certificates/_components/assignments/*`
- `apps/dashboard/src/app/(app)/network/certificates/_components/settings/*`
- `apps/dashboard/src/app/(app)/network/certificates/_components/issuance/*`

## Commands actually run (manager)

- `cd packages/schema && bun --bun vitest run src/global-migrations.spec.ts` → **4 passed**
- `cd apps/api/tier/fleet && bun --bun vitest run src/contract-surface.spec.ts src/modules/reachability/services/certificate-issuance src/modules/reachability/controllers/reachability-authorization.spec.ts src/modules/reachability/controllers/reachability.controller.spec.ts` → **9 files, 77 tests passed**
- `cd apps/api/tier/bff && bun --bun vitest run src/modules/network/network-tls.spec.ts src/modules/network/network-mappers.spec.ts src/modules/network/network-write.spec.ts src/modules/network/network-read.spec.ts src/modules/network/network-certificates.spec.ts src/orpc/http-surface.spec.ts src/authz-declarations.spec.ts` → **7 files, 46 tests passed**
- `cd apps/api/shared && bun --bun vitest run src/core/modules/domain/certificates/certificate-pem.spec.ts src/core/modules/domain/certificates/custom-certificate.service.spec.ts src/core/modules/domain/certificates/certificate-inventory.service.spec.ts src/core/modules/platform-ingress/services/tls-policy src/core/modules/platform-ingress/services/tls-lane-config src/core/modules/platform-ingress/services/lane-traefik-config/lane-traefik-config.spec.ts src/core/modules/traefik/services/published-ingress/published-ingress.spec.ts` → **8 files, 85 tests passed**
- `cd apps/dashboard && bun --bun vitest run src/domains/certificates/model.spec.ts src/domains/certificates/models/management.spec.ts` → **2 files, 23 tests passed**
- `bun --bun scripts/check-access-requirements.ts` → **OK (47 legacy procedures in 4 controllers excepted; no new exceptions)**
- `bun --bun scripts/check-contract-errors.ts` → **OK: 1783 procedures declare `.errors()`**
- `bun --bun scripts/check-contract-implementations.ts` → **OK: 1777 procedures across 7 contract packages**
- `bun --bun scripts/check-module-claims.ts`, `check-di-graph.ts`, `check-effect-runtime.ts` → **OK/PASS**
- `bun --bun scripts/check-dashboard-polling.ts` → **PASS: no new dashboard polling**
- `bun --bun scripts/check-design-tokens.ts` → **PASS: no new design-token findings**
- `bun --bun scripts/check-a11y-audit.ts` → **PASS: no new accessibility findings**
- `bun x prettier --check <touched files>` → **All matched files use Prettier code style**
- `bun check --no-script --no-follow-imports <new/modified owned files>` →
    - shared TLS/cert/contracts/schema files: **No type errors**
    - fleet new controllers/services/specs (31 files checked incl. dashboard): **clean**
    - remaining errors are pre-existing missing built package type declarations under
      `--no-follow-imports` (`@deployer/env`/`@deployer/environment` → `EnvService.get` in
      pre-existing platform-ingress module lines 49/67/75/76/77; `@deployer/mesh-client` in
      `reachability.module.ts`), not F03 code. No `tsc`/build/turbo run per rules.
- `bun --bun vitest run src/i18n/messages/coverage.spec.ts` (dashboard) → **fails only on
  stale literal-allowlist entries**: the three removed certificates-page strings listed in
  snippet 7, plus unrelated `apps/dashboard/src/app/(app)/fleet/events/page.tsx` entries
  added by another concurrent manager (F04). New F03 TSX has no unlisted literals.

## Expected failures until primary applies snippets

- `packages/schema/src/ownership/table-ownership.spec.ts` — four unclaimed tables until
  snippet 1.
- `packages/schema/src/__tests__/service-barrels.spec.ts` — fleet barrel missing four
  tables until snippet 2.
- `apps/api/tier/fleet/src/authz-declarations.spec.ts` / `controller-matrix.spec.ts`
  (non-owned test files) audit only `ReachabilityController`; the new controllers declare
  their own `accessRequired` middleware and pass `check-access-requirements`, but the
  hardcoded controller lists/counts in those tests may need the new controllers added by
  the primary if a count assertion fails.
- `apps/dashboard/src/i18n/messages/coverage.spec.ts` — snippet 7 (plus the other manager's
  stale entries).

## Blockers

None for the owned slices. The primary must apply snippets 1–7 (especially snippet 5 for
TLS policy/certificate dynamic config to reach Traefik, and snippet 6 for persisted ACME
resolver flags) and the dashboard allowlist cleanup. Commit plan: none (primary integrates).
