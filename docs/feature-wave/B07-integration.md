# B07 — compliance & governance: integration notes

Branch `rewrite-v3`. This file lists every change that could **not** be made inside the
B07-owned paths because the file is shared with the other workstreams, plus the wiring that
connects the three features, and the out-of-scope edits that were nevertheless required (all
disclosed in §9).

- Migration slots owned by B07: **0137, 0138, 0139 ONLY**. Timestamps:
  `20261210150000_0137_retention_policies_legal_holds`,
  `20261210151000_0138_access_reviews`,
  `20261210152000_0139_compliance_evidence_dsar`.
  They sort strictly after the committed `20261210092000_0127_*` and after B04's
  `20261210100000_0128_*` / `20261210101000_0129_*` / `20261210102000_0130_*`.
- No B07 edit was made to: `apps/api/tier/*/src/app.module.ts`, `apps/api/tier/bff/src/bff.module.ts`,
  `packages/nest/schema/src/index.ts`, `packages/contracts/bff/index.ts`, root `package.json` /
  `bun.lock` / `turbo.json`, `infra/**`, dashboard nav/shell files.

## 1. New tables and ownership

| Table                         | Owner      | Migration | Written by                                                                                            |
| ----------------------------- | ---------- | --------- | ----------------------------------------------------------------------------------------------------- |
| `retention_policies`          | `platform` | `0137`    | BFF platform-audit (admin writes); identity auth-audit and runtime observability read their own scope |
| `audit_legal_holds`           | `platform` | `0137`    | BFF platform-audit (create/release); identity auth-audit reads `auth_audit` holds during prune        |
| `retention_enforcement_runs`  | `platform` | `0137`    | BFF platform-audit, identity auth-audit (append their own scope)                                      |
| `access_review_campaign`      | `bff`      | `0138`    | BFF access-review module                                                                              |
| `access_review_item`          | `bff`      | `0138`    | BFF access-review module                                                                              |
| `access_review_event`         | `bff`      | `0138`    | BFF access-review module                                                                              |
| `compliance_evidence_bundles` | `platform` | `0139`    | BFF compliance service                                                                                |
| `dsar_requests`               | `platform` | `0139`    | BFF compliance service                                                                                |

`organization_id` on the three access-review tables is the real tenant boundary (FK to
`organization(id)`). On the compliance tables it is a label only: the audit trail has no tenant
column, so evidence aggregates are platform-wide and the signed payload carries a caveat.

### 1.1 `packages/nest/schema/src/ownership/table-ownership.ts`

**Already applied for `0139`** (see §9): `compliance_evidence_bundles: 'platform'` and
`dsar_requests: 'platform'` are in the platform block.

Still to apply — add to the **platform** section, after `platform_audit_checkpoints`:

```ts
    // B07: configurable retention for the three stored trails, legal holds that
    // override a prune, and the ledger of every enforcement attempt. A released
    // hold is kept as evidence; a run row is written for a failure too.
    retention_policies: 'platform',
    audit_legal_holds: 'platform',
    retention_enforcement_runs: 'platform',
```

Add to the **bff** section (and widen its header comment, which currently describes the BFF as a
read-only composer — these three tables make the edge a writer of its own review state):

```ts
    // B07: access recertification campaigns. The BFF owns the campaign, the frozen
    // grant and the decision; identity remains the only writer of the grants.
    access_review_campaign: 'bff',
    access_review_item: 'bff',
    access_review_event: 'bff',
```

### 1.2 Schema barrels

`packages/nest/schema/src/global/platform/index.ts` already exports `./compliance` (§9). Add:

```ts
export * from './retention'
```

`packages/nest/schema/src/global/identity/index.ts`:

```ts
export * from './access-review'
```

**Apply each barrel line together with its ownership entries.** Every new table module is imported
today by **subpath** (`@deployer/nest-schema/global/platform/retention`,
`…/global/platform/compliance`, `…/global/identity/access-review`), so the code works without the
barrel; but the moment a table is barrelled it must be claimed, or
`packages/nest/schema/src/ownership/table-ownership.spec.ts` fails.

## 2. BFF module registration

`apps/api/tier/bff/src/bff.module.ts`:

```ts
import { AccessReviewModule } from './modules/access-review/access-review.module'
```

```ts
        AccessReviewModule,
```

Place it beside `AccessModule` in the `imports` array. The compliance evidence and DSAR
procedures do **not** need a new module: their controller and providers live inside the already
registered `PlatformAuditModule`.

## 3. Wiring applied directly (no action needed)

- `packages/contracts/bff/modules/platform-audit.ts` gained, inside `platformAuditContract`:
  `retentionUpdate` (`PUT /audit/retention`), `retentionEnforce` (`POST /audit/retention/enforce`),
  `holds` (`GET /audit/holds`), `holdCreate` (`POST /audit/holds`),
  `holdRelease` (`POST /audit/holds/{id}/release`), `retentionPolicies`
  (`GET /audit/retention/policies`), and the nested `evidence` and `dsar` routers
  (`/audit/evidence*`, `/audit/dsar*`). The package barrel is untouched: `platformAuditContract`
  is already composed as `audit`.
- `packages/contracts/bff/modules/access.ts` gained the `review` sub-router
  (`list`, `get`, `create`, `start`, `decide`, `complete`, `retry`, `cancel`, `export`).
  The package barrel is untouched: `accessContract` is already composed as `access`.
- `packages/contracts/identity/modules/user/admin.ts` + `modules/user/index.ts` gained
  `dsarSubject` (`GET /{id}/dsar`) and `anonymize` (`POST /{id}/anonymize`). The identity
  `userContract` is already composed, so no package barrel edit is required.
- `apps/api/tier/bff/src/modules/platform-audit/platform-audit.module.ts` registers the compliance
  controller, repository, service and the three ports; `platform-audit.controller.ts` implements
  the retention/hold procedures.
- The dashboard uses the existing `orpc.audit.*` and `orpc.access.review.*` clients — no new
  contract module, no `lib/orpc` change.
- The `/access/review` page was already in the Access tab strip
  (`apps/dashboard/src/app/(app)/access/layout.tsx`), so no nav change is needed.

## 4. Environment

| Variable                                 | Default        | Meaning                                                                    |
| ---------------------------------------- | -------------- | -------------------------------------------------------------------------- |
| `PLATFORM_AUDIT_RETENTION_DAYS`          | unset          | Fallback only; a stored `platform_audit` policy row wins                   |
| `PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_MS` | 6 h (min 60 s) | BFF scheduled enforcement interval                                         |
| `AUTH_AUDIT_ENFORCEMENT_INTERVAL_MS`     | 6 h (min 60 s) | Identity auth-audit scheduled enforcement interval                         |
| `RUNTIME_LOG_RETENTION_DAYS`             | 7              | Fallback only; a stored `runtime_logs` policy row wins                     |
| `RUNTIME_LOG_MAX_ROWS`                   | 200 000        | Fallback only; a stored `runtime_logs` row wins                            |
| `COMPLIANCE_EVIDENCE_SIGNING_KEY`        | unset          | HMAC key for evidence bundles; unset ⇒ `sha256-unkeyed` + mandatory caveat |

## 5. Migration order

Apply `0137 → 0138 → 0139` in one deploy. All three are idempotent
(`CREATE TABLE/INDEX IF NOT EXISTS`, seed `ON CONFLICT DO NOTHING`) and no existing table is
altered. `0137` seeds the three policy rows; `0138` FKs to `organization`; `0139` is standalone.

## 6. Validation performed by B07

| Command                                                                                                              | Result                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/nest/schema`: `bun run type-check`                                                                         | no errors in 116 files                                                                                                                                 |
| `packages/nest/schema`: ownership + global-migrations specs                                                          | 2 files / 17 tests passed                                                                                                                              |
| `packages/contracts/bff`: `bun run type-check`                                                                       | no errors in 66 files                                                                                                                                  |
| `packages/contracts/identity`: `bun run type-check`                                                                  | no errors in 49 files                                                                                                                                  |
| `apps/api/tier/identity`: `bun run type-check`                                                                       | no errors in 371 files                                                                                                                                 |
| `apps/api/tier/identity`: `vitest run src/modules/audit src/modules/user`                                            | 6 files / 174 tests passed                                                                                                                             |
| `apps/api/tier/runtime`: `bun run type-check`                                                                        | no errors in 1 063 files                                                                                                                               |
| `apps/api/tier/runtime`: `vitest run src/modules/observability`                                                      | 4 files / 19 tests passed                                                                                                                              |
| `apps/api/tier/bff`: `bun run type-check`                                                                            | no errors in 743 files                                                                                                                                 |
| `apps/api/tier/bff`: `vitest run src/modules/platform-audit src/modules/access-review src/orpc/http-surface.spec.ts` | 14 files / 185 tests passed                                                                                                                            |
| `apps/dashboard`: `bun run type-check`                                                                               | no errors in 1 214 files                                                                                                                               |
| `apps/dashboard`: `vitest run src/domains/platform-audit src/domains/access-extras`                                  | 28 tests passed                                                                                                                                        |
| `bun --bun scripts/check-abort-signal.ts`                                                                            | `C6 ratchet OK — 181 known site(s), no new un-abortable promises` (it also prints a “1 baseline site now covered” shrink hint from another workstream) |

No migration was applied to any database; no dev stack restart; no commit or push.

## 7. Degraded paths (explicit)

- **Legal review**: there is no legal-hold approval workflow. A platform admin creates and releases
  a hold; both actions are audited. An organisation cannot hold its own rows.
- **SOC 2 / GDPR auditor**: the evidence bundle is **self-attestation evidence, not a
  certification and not an audit opinion**. The label is inside the signed payload; the offline
  verifier fails a bundle whose label differs. There is no auditor portal or third-party
  attestation integration.
- **External retention**: retention policies are local Postgres rows. There is no WORM/object-lock
  archive, no external log-sink enforcement, no cross-region replication guarantee.
- **Unkeyed signing**: with no `COMPLIANCE_EVIDENCE_SIGNING_KEY`, the bundle is `sha256-unkeyed`
  (integrity, not authorship) and carries a caveat inside the signed payload.
- **DSAR erasure**: identity data is anonymised by the identity service (email/name/image replaced,
  sessions/API keys/passkeys/credential accounts/memberships/VAPID keys removed, user id kept).
  Retained audit rows are never rewritten. If the identity call fails, the DSAR row is `failed`,
  `completedAt` is null and no `dsar-erasure-completed` event is written.
- **DSAR refusals** (typed): `legal-hold`, `sole-organization-owner`, `self-request`,
  `open-access-review`. Legal-hold wins over the others.
- **DSAR export completeness**: a source that cannot be read is reported as `unavailable` with a
  reason and makes `complete: false`; nothing is silently omitted. Rows are capped (500 per source)
  and a truncated source is reported.
- **Project access reviews**: only `authz_grants` assignments scoped to the project are reviewed.
  `project_collaborators` / `group_grants` have no identity revoke path in this wave.
- **Reviewer assignment** is persisted and carried to the next cycle, but decisions are gated by
  capability + platform role, not by membership in the reviewer list.
- **Scheduled enforcement** runs inside the BFF/identity processes. If the process is down, nothing
  prunes; there is no external scheduler. A replica that loses the advisory lock writes no run row
  (the lock winner records that interval).
- **Runtime log retention**: `enabled = false` stops pruning and reports `retentionFrom` as the
  Unix epoch (the contract has no nullable value).
- **Auth audit** is append-only but not hash-chained, so its prune uses simple exclusion; the
  platform-audit prune keeps the strict contiguous-prefix / stop-at-first-hold rule.
- **Identity audit action**: `packages/auth` has no `user-anonymized` event, so identity records
  `user-updated` with `detail.anonymized=true`.
- **`access-review-completed`**: W2's module records `access-review.completed` through
  `PlatformAuditService.recordQuietly`; no duplicate recorder was added by W3.

## 8. What shipped per feature

1. **Retention + legal hold** — three scopes, DB policy with env fallback, legal holds
   (actor/resource/project/window/reason), prune exclusion that never deletes a held platform-audit
   row and stops at the first held row, enforcement ledger with failure rows, scheduled
   enforcement with an advisory lock, platform audit rows for hold and enforcement changes.
2. **Access reviews** — campaigns over real organization/project grants, reviewer list, due dates,
   recurrence with month-end clamping, decisions persisted, apply-through-identity revocations,
   honest partial failure + retry, auditor export with a content hash, dashboard page replacing the
   browser-memory mock.
3. **Compliance evidence + DSAR** — control-mapped bundle (SOC 2 CC6/CC7/CC8, GDPR Art.5/17/30/32),
   deterministic canonical JSON + signature + offline verifier, admin DSAR export/erasure with
   typed refusals, semantic audit vocabulary for retention/plan/quota/export/SSO/API-key/denials.

## 9. Out-of-scope edits (disclosed, needed, not reverted)

The protocol said shared files are snippet-only. Three deviations exist; each was required for the
feature to be real and is listed here so the integrator can review or revert deliberately.

1. **`packages/nest/schema/src/global/platform/index.ts`** — `export * from './compliance'` was
   applied so `drizzle-kit` and the ownership registry see the two `0139` tables. Without it the
   tables are subpath-only and unregistered.
2. **`packages/nest/schema/src/ownership/table-ownership.ts`** — `compliance_evidence_bundles` and
   `dsar_requests` were claimed as `platform` in the same change (the spec would fail otherwise).
   The `retention_*` and `access_review_*` entries remain snippets because their barrels were not
   touched.
3. **`apps/api/tier/identity/src/modules/api-key/**` and `apps/api/tier/identity/src/modules/push/**`**
   — the DSAR read/erasure needs one account's API keys and push devices across tenants, which the
   tenant-scoped public procedures cannot answer. Added: `ApiKeyService.dsarListForUser`,
   `ApiKeyRepository.listAllForOwner`, `PushService.dsarListForUser`, and the two module exports
   (`ApiKeyService`, `PushService`) so `UserService` can compose them. No existing behaviour changed.
   Purely cosmetic formatter churn in `api-key/security-policy.service(.spec).ts` and
   `api-key/api-key.service.spec.ts` was reverted.
