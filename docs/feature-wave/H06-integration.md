# H06 — Enterprise identity, access & approvals: integration handoff

Bundle **H06** of the H-wave roadmap (`docs/feature-wave/H00-roadmap.md`): live grant-condition /
group-grant / node-selector enforcement; action-bound approval workflow enforcement; API-key CIDR
network allowlists; organization-scoped MFA/passkey policy; service accounts for machine identity.

Worktree `/Users/mathis/.local/share/opencode/worktree/hwave`, branch `hwave`, HEAD `363c03050`.
No manager or worker committed or pushed. Shared files are **not** edited here except the additive
auth/authz/audit changes recorded below; exact snippets for the primary are collected in the
shared-file section. Files owned by other bundles (H01 runtime app, H07 config-repo/compose/flags)
were not reverted; this worktree contains their concurrent edits too.

## Status

**Done** for all five features (schema, identity/authz/auth, contracts, BFF, dashboard models/UI,
CLI, targeted tests). Remaining items are shared-file integration snippets and the literal-allowlist
stale entry below; no H06 source blocker.

## Slots, tables and migrations

H06 owns slots **0343–0347** (`20261216014400`–`20261216014800`, one minute per slot).

- **0343** `packages/schema/migrations/global/20261216014400_0343_api_key_ip_allowlist/migration.sql`
  — `apikey.ip_allowlist jsonb NOT NULL DEFAULT '[]'::jsonb`
  (`packages/schema/src/global/identity/auth.ts` `apikey.ipAllowlist`). Empty array = unrestricted;
  idempotent `ADD COLUMN IF NOT EXISTS`.
- **0344** `packages/schema/migrations/global/20261216014500_0344_org_mfa_policy/migration.sql`
  — `auth_mfa_policy.organization_id text` nullable FK `organization(id) ON DELETE CASCADE`, index
  `auth_mfa_policy_organization_id_idx`, partial unique
  `auth_mfa_policy_organization_uidx (organization_id) WHERE organization_id IS NOT NULL`, CHECK
  `auth_mfa_policy_scope_coherence_check` (`organization_id IS NULL AND id='platform'` OR
  `organization_id IS NOT NULL AND id LIKE 'org:%'`). Platform singleton remains `id='platform'`.
  Drizzle `packages/schema/src/global/identity/mfa-policy.ts`.
- **0345** `packages/schema/migrations/global/20261216014600_0345_service_accounts/migration.sql`
  — tables `service_accounts` (org/name live partial unique, status check), `service_account_tokens`
  (hash unique, active-token partial index, lineage, expiry/revocation), `service_account_memberships`
  (project/group/environment scope unique + check); guarded FKs; Drizzle
  `packages/schema/src/global/identity/service-account.ts` (re-exported from existing `auth.ts`, so no
  schema barrel edit).
- **0346** `packages/schema/migrations/global/20261216014700_0346_approval_action_binding/migration.sql`
  — nullable `access_requests.action_type`, `action_id`, `resource_hash` columns
  (`packages/schema/src/global/identity/approval.ts`).
- **0347** — **reserved / unused** (no schema change needed).

### Ownership registry + identity service barrel additions (primary applies — NOT edited by H06)

`packages/schema/src/ownership/table-ownership.ts` (`TABLE_OWNERSHIP` identity block):

```ts
service_accounts: 'identity',
service_account_tokens: 'identity',
service_account_memberships: 'identity',
```

`packages/schema/src/service/identity/index.ts`:

```ts
export {
    serviceAccountMemberships,
    serviceAccountTokens,
    serviceAccounts,
} from '../../global/identity/service-account'
```

Without these, `table-ownership.spec.ts` / `service-barrels.spec.ts` report the three service-account
tables unclaimed/unexported.

## Feature summaries

### 1. Live grant-condition / group-grant / node-selector enforcement

- Shared pure evaluator `packages/auth/src/authz/conditions.ts` (7 kinds from G08: `owner`,
  `environment`, `time`, `ip`, `cidr`, `ip-range`, `weekday`; canonical IPv4/IPv6 CIDR, UTC weekday,
  fail-closed malformed/missing facts; `client_ip_unavailable` when an IP fact is unavailable;
  `parseStoredGrantCondition`/`conditionFromStoredGrant`/`conditionSummary`/violation mapper).
  `Facts.ip`, typed `Condition`, `Decision.conditionRefusal`, `PermissionViolation`; additive exports
  from `packages/auth/src/authz/index.ts` and `@deployer/auth/permissions`.
- Identity `permissionSnapshotReader` no longer skips conditioned grants or `node_selector`:
  reads `authz_grant_conditions` + JSONB fallback, resolves selectors against active/healthy
  `cluster_nodes` labels (`resolveNodeSelector`), folds `group_grants` (user and matching role
  subjects) with group ladder mapping, root-project/cycle/depth/tenant checks, fail-closed
  omissions, and exposes violations. `PermissionResolverService` returns decisions/violations;
  missing client IP fails closed `client_ip_unavailable`.
- Shared live gate (`loadRoleCatalogue` + `role-catalog.ts` + `access-policy.ts`): conditioned
  assignments and selector-expanded assignments are included in the snapshot; `scopedRoleGrants`
  evaluates conditions with available facts (missing facts fail closed), deny-first preserved;
  node inventory failure omits assignments fail-closed. `roleTableStore`/`actorCeilingStore`
  continue to constrain by credential/MFA.
- Identity `RoleService.effectiveExplain`/`simulate` evaluate the same conditions, node selectors
  and group grants; identity contract `role/effective.ts` adds `roleViolationSchema` and additive
  `violations` on decisions/explain/simulation plus `client_ip_unavailable` in `conditionRefusal`.
  BFF access contract/mapper carry the same fields; dashboard preview rows and warning alerts show
  live verdict/violations/refusal labels (`live-verdict-copy.ts`).
- Node inventory is read from `cluster_nodes` (ownership `'fleet'`) through the global DB in
  identity/shared; failure fails closed with `node_selector_unresolved` (`dependency:
node_inventory`). The identity authz catalogue snapshot contract carries
  `condition`/`scopeSelector`/`violations` so remote snapshot peers preserve enforcement.

### 2. Action-bound approval workflow enforcement

- Schema 0346 + Drizzle `approval.ts` add nullable `actionType`/`actionId`/`resourceHash`.
- Identity approval domain (`approval.action.ts`, `approval.gate.ts`, `approval.errors.ts`,
  `approval.policy.ts`, `approval.repository.ts`, `approval.service.ts`, controller):
    - `approvalActionHash(actionType, actionId, resourceHash)` canonical sha256 binding.
    - `APPROVAL_ACTION_POLICIES` (keyed by `actionType`, with `allowCapableBypass`):
      `organization.role_binding.grant|revoke`, `service-account.token.mint`,
      `service-account.token.rotate` (added follow-up), `service-account.token.revoke`,
      `service-account.revoke`, `api_key.revoke`, `user.delete`.
    - API: `requestAction`, `requireAction`, `requireActionFor`, `consumeAction`, `statusFor`,
      reusable `withActionApproval(input, mutation)`. Repository `findLatestForAction` and atomic
      `consumeAction` match exact requester/actionHash/actionType/actionId/resourceHash, status
      `approved`, `consumed_at IS NULL`, unexpired; distinct-approver count hardened.
    - Typed refusals: `ApprovalPolicyMissing` (`approval_policy_missing`), `ApprovalExpired`
      (`approval_expired`), `ApprovalAlreadyConsumed` (`approval_already_consumed`),
      `ApprovalRequired` (`approval_required`), existing `ApprovalForbidden`/`ApprovalInvalid`/
      `ApprovalNotFound`. Request with no policy writes no row; expired/consumed/wrong actor/
      resource/tenant mutate nothing.
    - Contracts add `approval.requestAction` POST `/approvals/action`, `approval.requireAction` POST
      `/require-action`, optional binding fields on request/list/require and `accessRequestSchema`.
    - Service-account mint/rotate/revoke/account-revoke call `requireAction` **before** any repository
      mutation or audit (F5; policy keys above). Existing `UserService.delete` still uses legacy
      `ApprovalService.require` (documented runtime/primary snippet below); runtime app exec/deploy
      paths are owned by H01/H02 and were not touched.
- BFF inbox contract/service add `actionType`/`actionId`/`resourceHash`/`status`/`expired`/
  `consumedAt`/`to` fields and approval links (`/inbox?approval=<id>`); dashboard
  `domains/inbox/approval-status.ts` pure model + spec for status/expiry/binding/links.
- Runtime integration snippet (for primary/H01/H02; not edited):

```ts
// policy map: add an APPROVAL_ACTION_POLICIES entry for the concrete high-risk actionType,
// e.g. runtime deployment break-glass or container exec, then guard the mutation:
import { withActionApproval } from '@identity/modules/approval/approval.gate'
import { approvalActionHash } from '@identity/modules/approval/approval.action'

yield *
    withActionApproval(
        {
            actionType: 'runtime.deployment.break_glass',
            actionId: deploymentId,
            resourceHash: approvalActionHash(
                'runtime.deployment.break_glass',
                deploymentId,
                resourceHash
            ),
            permission: 'deployment:break-glass',
        },
        mutateDeployment()
    )
```

For a peer service that reaches identity over the mesh, call the action-bound guard
`requireAction({ actionType, actionId, resourceHash, permission })` via `ApprovalGuard` / the
identity `approval.requireAction` contract before the protected write (same typed refusals). Add
the requested `actionType` to `APPROVAL_ACTION_POLICIES` in
`apps/api/tier/identity/src/modules/approval/approval.policy.ts` first; otherwise the guard fails
closed with `approval_policy_missing`.

### 3. API-key CIDR network allowlists

- Shared pure module `packages/auth/src/server/credentials/ip-allowlist.ts` (exported from
  `@deployer/auth/server`): canonical IPv4/IPv6 address/CIDR validation/normalization (host bits
  zero, no leading-zero octets/zone/port, compressed lowercase IPv6, IPv4-mapped handling),
  `normalizeIpAllowlist` (`invalid_ip_allowlist`), `evaluateIpAllowlist`
  (`client_ip_unavailable` / `ip_not_allowed`), `ipAllowed` (IPv6 CIDR + exact), limits 64 entries.
  `tokenRefusal` returns typed codes; `credentials.spec`/`ip-allowlist.spec` cover IPv4/IPv6 edges.
- `apikey.ipAllowlist` persisted/read; identity contracts `apiKeySchema.ipAllowlist`, create/rotate
  bodies optional `ipAllowlist`; service canonicalizes before mint; rotate preserves old list unless
  explicit override (`[]` clears replacement), old key row/lifetime unchanged during overlap;
  `rotateScheduled` preserves; audit `api-key-created`/`api-key-rotated` include allowlist
  details/counts/changed flag. Invalid list → `ApiKeyIpAllowlistInvalid` (validation, public message
  `invalid_ip_allowlist: ...`).
- Live enforcement before permissions: `AuthModule` credential reader selects
  `apikey.ipAllowlist` and passes trusted-proxy configuration; `SessionResolver` derives client IP
  only from configured `API_KEY_TRUSTED_PROXY_HEADERS` (comma-separated header names; default none →
  fail closed `client_ip_unavailable` for allowlisted keys; `x-forwarded-for` uses leftmost valid
  entry; other headers single value; malformed fails closed); non-empty allowlist checked before
  `applySessionCredential`/MFA/permission resolution; refusal throws typed `SessionIpRefused` which
  `requireAuth` maps to HTTP 403 Forbidden with reason `${code}: ${reason}`; non-allowlisted keys
  and normal sessions unchanged. Corrupt stored allowlist fails closed via non-matching sentinel.
  BFF edge captures configured trusted headers and forwards them to local session resolution and
  service fan-out (`service-auth-context*.ts`).
- BFF access contract/mapper/service forward `ipAllowlist` on `access.keys.create`/`rotate`/views;
  dashboard create/rotate sheets and key details add allowlist input/display (`key-copy.ts`,
  `key-model.ts`); CLI `access key-create`/`key-rotate` accept repeatable `--allow-cidr` (and
  `--clear-allowlist`), list renders allowlist summary.
- Deployment configuration snippet (manual path, required behind a proxy):

```bash
# names trusted to carry the client address; unset/empty => allowlisted keys fail closed
API_KEY_TRUSTED_PROXY_HEADERS=x-forwarded-for,x-real-ip
```

Only configure headers your edge proxy overwrites/sanitizes. The dashboard proxy already forwards
`x-real-ip`/`x-forwarded-for`; BFF edge forwards the configured names to peers and the service
resolver enforces on each leg. Without this env, an API key with a non-empty allowlist returns 403
`client_ip_unavailable`.

### 4. Organization-scoped MFA/passkey policy

- Schema 0344 + `mfa-policy.ts` org columns. Pure merge helper
  `apps/api/shared/src/core/authz/mfa-policy.ts`: `mergeMfaPolicies`, `mfaPolicyWeakensFloor`;
  platform floor → org ceiling (org may enable/stricter factor/union roles or projects; empty list
  means all, cannot disable/lower/narrow floor; absent rows stay null/disabled default honestly).
- Identity `SecurityPolicyService` + controller/contracts `security`:
  `getOrganizationMfaPolicy` GET `/security/organizations/{organizationId}/mfa-policy`,
  `updateOrganizationMfaPolicy` POST same, `clearOrganizationMfaPolicy` DELETE same; view
  `{ organizationId, platform, organization, effective }`; org write requires target-org
  `owner`/`admin` membership (cross-org/non-member/lower role → `SecurityPolicyForbidden`; platform
  roles do not bypass membership); unknown role or floor weakening → `SecurityPolicyInvalid`;
  audit `organization-mfa-policy-updated`/`cleared` (platform audit actions). Existing platform
  `getMfaPolicy`/`updateMfaPolicy` preserved.
- Runtime enforcement wired: `loadRoleCatalogue` loads platform + all org rows
  (`mfaOrganizationPolicies` map), authz catalogue snapshot contract/controller carries optional
  `condition`/`scopeSelector`/`violations`/`mfaOrganizationPolicies` for remote peers,
  `role-catalogue.module.ts` refreshes/install them; `access-policy.ts` computes effective policy
  for `actor.organizationId ?? currentOrganizationId()` via `mergeMfaPolicies` and filters
  mutating/disclosing capabilities with MFA source; `SessionResolver` sets `mfaRequired` against the
  effective policy for the session's `activeOrganizationId`/tenant ALS. Org cannot weaken platform
  floor; absent org row uses platform/default; other org unaffected.
- BFF `identitySso.securityPolicy` adds `getOrganization`/`updateOrganization`/`clearOrganization`
  paths `/identity-sso/security/organizations/{organizationId}/mfa-policy`; service/controller
  forward to identity. Dashboard `settings/authentication` mounts `OrganizationMfaPolicyPanel`
  using `mfa-policy-model.ts` (`.ts` copy module) showing platform floor/override/effective; CLI
  `security mfa-show/mfa-set/mfa-reset` (platform default or `--organization`) reads/writes.

### 5. Service accounts for machine identity

- Schema 0345 tables as above; no interactive login endpoints.
- Identity `modules/service-account/**` (`service-account.service.ts`, `.repository.ts`,
  `.rules.ts`, `.errors.ts`, `.controller.ts`) registered in existing `OrganizationDomainModule`
  (also imports `ApprovalDomainModule`); organization contract namespace
  `organization.serviceAccounts.*`:
  `list` GET `/organizations/{organizationId}/service-accounts`,
  `get` GET `.../{accountId}`, `create` POST `...`, `revoke` DELETE `.../{accountId}`,
  `mintToken` POST `.../{accountId}/tokens`,
  `rotateToken` POST `.../{accountId}/tokens/{tokenId}/rotate`,
  `revokeToken` DELETE `.../{accountId}/tokens/{tokenId}`.
  Create body `{ name, description?, role, expiresInDays?, memberships? }`; mint body
  `{ name?, expiresInDays? }`; rotate body `{ expiresInDays?, overlapHours? }`.
- Tenant/role rules: caller must be org member `owner`/`admin` (`ServiceAccountForbidden` otherwise;
  cross-org account/token access hidden/refused); account `role` must be a known platform role
  strictly ranked below the caller's platform role; memberships project/group/environment must
  exist inside the same organization (`scopeTargetExists`); account expiry optional 1..365d.
- Tokens: prefix `dsa_` + 32 random bytes base64url; persisted only as SHA-256 hash + 12-char prefix
    - role/expiry/lineage; raw token returned once on mint/rotate, never in list/get/audit; audit
      actions `service-account-created`, `service-account-revoked`, `service-account-token-minted`,
      `service-account-token-rotated`, `service-account-token-revoked` (added to
      `AUTH_AUDIT_ACTIONS`; also present in identity platform audit list). Rotation overlap default
      24h/max 72h caps old token expiry; refuse revoked/expired/already-rotated; revoke account revokes
      active tokens atomically. Mint/rotate/revoke/account-revoke call action-bound approval
      `requireAction` before mutation/audit (policies in feature 2).
- Pure helper `apps/api/shared/src/core/authz/service-account-token.ts` + spec: format checks,
  hashing, `evaluateServiceAccountTokenRecord` (forbidden/revoked/expired at boundary), synthetic
  `serviceAccountSessionShape` (`kind:'service_account'`, org in session `activeOrganizationId`, no
  raw/hash).
- Live bearer auth wired: `SessionResolver` accepts `x-service-account-token` or
  `Authorization: Bearer dsa_…`, hashes, resolves DB row via `AuthModule` port, returns synthetic
  session; refusals `SessionServiceAccountRefused` codes `service_account_forbidden|revoked|expired`
  → HTTP 403 Forbidden reason `${code}: ${reason}`; malformed/ambiguous credentials fail closed.
  Best-effort `lastUsedAt` update. BFF edge preserves service-token headers and forwards trusted
  proxy headers; identity `authz-declarations.spec.ts` registers `ServiceAccountController`.
- BFF `organizations.serviceAccounts.*` mirrors all procedures; BFF mapper/service/controller
  forward with typed errors; contract spec + service specs added. Dashboard organizations settings
  mounts `ServiceAccountsPanel` with hooks/model/copy (`service-accounts-model.ts`, `.ts` copy) for
  list/create/revoke/mint/rotate/revoke token and reveal-once display. CLI `service-accounts
list/show/create/revoke/mint-token/rotate-token/revoke-token` (explicit `--organization`).
- Known integration caveats: synthetic session carries org in `session.activeOrganizationId`, but
  tenant ALS is sourced from request `x-organization-id`/tenant header; direct service-token calls
  must send `x-organization-id` (or BFF edge/claim org propagation) so org-scoped reads resolve the
  token's tenant instead of the default tenant. `packages/auth/src/server/actor-claim.ts` has no
  organization id / `service_account` principal field yet; optional claim snippet below.

## Shared-file snippets (primary applies)

### 1. Schema ownership + identity service barrel

See "Ownership registry + identity service barrel additions" above.

### 2. Dashboard literal allowlist stale entry

`apps/dashboard/src/i18n/messages/literal-allowlist.ts:199` still lists the removed rotation
confirm title (now `RotateKeySheet` uses `KEY_COPY.rotateTitle`):

```ts
// remove this stale H06 entry (the literal no longer exists in access/keys/page.tsx)
{ file: "apps/dashboard/src/app/(app)/access/keys/page.tsx", literal: "Rotate the API key ${rotating?.name ?? ''}?", reason: "Residual English copy not yet extracted to the en/de catalogue; extract it, do not add new entries." },
```

New H06 dashboard copy lives in `.ts` modules (`domains/access/models/{key-copy,live-verdict-copy}.ts`,
`domains/identity-sso/models/mfa-policy-model.ts` copy constants,
`domains/organizations/models/service-accounts-copy.ts`); no new allowlist entries were added.
Regenerate/trim via the primary literal-allowlist flow (other stale entries from concurrent bundles
also present in the shared worktree).

### 3. BFF OpenAPI snapshot / SDK / docs regeneration

Regenerate BFF OpenAPI snapshot (`apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json`), SDK
generated types/client (`packages/sdk/src/generated/*`) and API reference docs. Changed/new surface:

- `access`: `accessApiKeySchema.ipAllowlist`; `access.keys.create`/`rotate` optional `ipAllowlist`;
  `accessEffectiveExplainSchema`/`accessSimulationSchema` and decisions add `violations` (and
  `conditionRefusal: 'client_ip_unavailable'`); `accessApiKeySchema` allowlist.
- `identitySso.securityPolicy`: `getOrganization`, `updateOrganization`, `clearOrganization`
  (`/identity-sso/security/organizations/{organizationId}/mfa-policy`) + org policy view.
- `organizations.serviceAccounts`: list/get/create/revoke/mintToken/rotateToken/revokeToken and
  account/token/membership/issued-token schemas.
- `inbox`: approval list/decision optional action/status/expiry/consumed/link fields.
- Identity contracts: `security` org MFA procedures; `organization.serviceAccounts.*`; `approval`
  `requestAction`/`requireAction` + binding fields; `role/effective` violations and
  `client_ip_unavailable`; `api-key` `ipAllowlist`; authz catalogue snapshot optional
  `condition`/`scopeSelector`/`violations`/`mfaOrganizationPolicies`.
- No new dashboard routes/pages; route registry and dashboard shell/nav/settings-areas untouched.

### 4. Runtime approval snippet

See feature 2 above (`withActionApproval` / `requireAction` + `APPROVAL_ACTION_POLICIES` entry).

### 5. Optional organization-bearing actor claim (multi-peer MFA / service-account tenant)

`packages/auth/src/server/actor-claim.ts` currently carries no organization id or
`service_account` principal. Today peers get the active org via forwarded `x-organization-id`
(`serviceAuthHeaders`) and ALS; service-account direct callers must send the same header. If
claim-only propagation is required, extend `actorClaimSchema`, `ActorClaimSubject`,
`signActorClaim`, `actorFromClaim` with optional `organizationId`/`principal` and pass
`session.session.activeOrganizationId ?? session.user.organizationId ?? currentOrganizationId()`
from BFF `claimIssuer`; verify claim spec and MFA/service-account session specs again.

### 6. Shared files edited additively by H06 (already in tree; no primary edit needed)

- `packages/auth/src/authz/{types.ts,conditions.ts,evaluate.ts,index.ts,group-access/group-access.ts}`,
  `packages/auth/src/permissions/{permission-store.ts,node-selector.ts,catalogue-assignments.ts,evaluate.ts,resolver.ts,index.ts}`,
  `packages/auth/src/server/{credentials/credentials.ts,credentials/ip-allowlist.ts,session.ts,index.ts,audit/events.ts}`.
- `apps/api/shared/src/core/authz/{role-catalogue.loader.ts,role-catalogue.module.ts,role-catalog/role-catalog.ts,access-policy/access-policy.ts,mfa-policy.ts,service-account-token.ts}`
  and `apps/api/shared/src/core/modules/auth/{auth.module.ts,orpc/session-resolver/session-resolver.ts,orpc/middlewares/middlewares.ts}`.
- `apps/api/tier/bff/src/clients/{service-auth-context.ts,service-auth-context.edge.ts}`.
- `apps/api/tier/identity/src/modules/audit/platform-audit-events/platform-audit-events.ts`
  (`organization-mfa-policy-updated|cleared`, service-account action names) and
  `apps/api/tier/identity/src/authz-declarations.spec.ts` (service-account controller registration).
- `apps/api/tier/identity/src/modules/organization/organization.module.ts` (registers
  service-account controller/repository/service; imports `ApprovalDomainModule`).
- `packages/contracts/identity/modules/{organization/index.ts,organization/service-account.ts,security/index.ts,approval/index.ts,role/effective.ts,api-key/{schema.ts,crud.ts},authz-catalogue/index.ts}`.
- `packages/contracts/bff/modules/{access/access.ts,attention/inbox.ts,identity/identity-sso.ts,identity/organizations.ts}`.
- `packages/schema/src/global/identity/{auth.ts,mfa-policy.ts,approval.ts,service-account.ts}`.
- `apps/docs`/OpenAPI not regenerated by H06 (primary owns generated artifacts).

## Typed refusals and degraded paths

- **Live conditions**: missing/unreadable client IP for `ip`/`cidr`/`ip-range` grants fails closed
  with refusal/violation `client_ip_unavailable` (`dependency: trusted_proxy_client_ip`); missing
  other facts fail closed (`missing_request_fact` / `condition_not_met` / `unknown_condition`);
  node inventory unavailable/selector unresolvable → `node_selector_unresolved`
  (`dependency: node_inventory`); malformed conditions/selectors never allow; deny-first.
- **Approvals**: `approval_policy_missing` (no policy row; no write), `approval_expired`,
  `approval_already_consumed`, `approval_required`; requester cannot self-decide; step-up required
  to decide; atomic consume exact binding; wrong actor/resource/tenant/expired/consumed refuses
  without mutation. Service-account high-risk actions are ungated only with an approval or
  policy-permitted capable bypass (revocation actions may bypass with `token:revoke`; grant/mint/
  rotate do not).
- **API-key allowlist**: `invalid_ip_allowlist` at write; request-time `client_ip_unavailable`
  (no configured trusted proxy header / missing/garbled IP) or `ip_not_allowed` → 403 Forbidden
  reason `${code}: ${reason}` before capability resolution; corrupt stored allowlist fails closed;
  empty allowlist explicitly unrestricted; IPv6/IPv4 exact/CIDR supported.
- **Org MFA policy**: cross-org/non-member/lower-org-role `SecurityPolicyForbidden`; unknown role or
  floor-weakening write `SecurityPolicyInvalid` (no row stored/audit); absent org/platform rows
  return null/disabled default rather than fabricated enabled policy; platform floor always wins;
  org enforcement applies per active org/tenant.
- **Service accounts**: `ServiceAccountForbidden` (`service_account_forbidden`), revoked/expired
  (`service_account_revoked`/`service_account_expired`), invalid/not-found/conflict; bearer token
  refusals map to 403 with exact code prefix; raw token/hash never returned by reads or audit;
  revoked/expired/rotated replay refused before mutation; cross-org operations refuse; no
  interactive login. Direct token tenant scoping requires `x-organization-id`/ALS or future claim
  propagation as noted.

## Validation actually run (targeted; no root builds/tsc/install)

Manager final runs unless noted:

- `packages/schema`: `bun --bun vitest run src/global-migrations.spec.ts src/global/identity/h06-migrations.spec.ts src/global/identity/approval-action-binding-migration.spec.ts`
  → **3 files / 19 tests passed**.
- `packages/auth`: `bun --bun vitest run src/server/credentials/ip-allowlist.spec.ts src/server/credentials/credentials.spec.ts src/authz/conditions.spec.ts src/authz/authz.spec.ts src/permissions/live-enforcement.spec.ts src/permissions/permissions.spec.ts src/server/session.spec.ts src/authz/actor/actor.spec.ts src/audit/events.spec.ts src/audit/request.spec.ts`
  → **10 files / 123 tests passed**.
- `apps/api/shared`: `bun --bun vitest run src/core/authz/mfa-policy.spec.ts src/core/authz/role-catalog/role-catalog.live.spec.ts src/core/authz/role-catalog/role-catalog.spec.ts src/core/authz/access-policy/access-policy.spec.ts src/core/authz/service-account-token.spec.ts src/core/modules/auth/orpc/session-resolver/session-resolver.spec.ts src/core/modules/auth/orpc/middlewares/middlewares.spec.ts`
  → **7 files / 94 tests passed**.
- `apps/api/tier/identity`: `bun --bun vitest run` on authz live-snapshot, permission-resolver,
  role effective-access/role.repository/role.service/live-parity/role-access-matrix, approval
  service/action, api-key service/repository/authenticates/rotate-scheduled, security-policy &
  org-mfa specs, service-account rules/service, organization-role-binding service,
  authz-declarations → **20 files / 256 tests passed**; `src/modules/authz/authorization-checks.spec.ts`
  → **1 file / 9 tests passed**.
- `apps/api/tier/bff`: `bun --bun vitest run --config vitest.config.mts` on inbox service,
  identity-sso security/scim, organizations service/mapper/service-accounts contract/role-binding,
  access mapper/credentials/preview/roles, authz-declarations, service-auth-context.edge →
  **13 files / 124 tests passed**.
- `apps/dashboard`: `bun --bun vitest run --config vitest.config.mts` on access key/template
  models, inbox approval-status, identity-sso mfa/sso-status/scim-groups models, organizations
  service-accounts/role-bindings models → **8 files / 83 tests passed**.
- Dashboard literal gate: `bun --bun vitest run --config vitest.config.mts src/i18n/literal-scan.spec.ts src/i18n/messages/coverage.spec.ts`
  → **1 failed | 1 passed (13 tests passed)**; H06 failure is only the stale allowlist entry at
  `literal-allowlist.ts:199` (`"Rotate the API key ${rotating?.name ?? ''}?"`); other failures are
  concurrent H07 `draft-notice` literals. No new H06 unlisted literals.
- CLI worker (while worktree package dists were temporarily resolvable): `bun --bun vitest run`
  on `apps/cli/src/commands/client/access/access.spec.ts`, `security/security.spec.ts`,
  `service-accounts/service-accounts.spec.ts`, `client-commands.spec.ts` → **4 files / 29 tests
  passed**; `src/cli.module.spec.ts` → **1 passed**. Manager rerun from clean worktree fails at
  import resolution because workspace packages (`@deployer/nest-effect`, `@deployer/orpc-utils`)
  have no built `dist` (5 suites, 0 tests; logged).
- `packages/contracts/bff` `modules/access/access.spec.ts`: cannot run in this worktree (unresolved
  `@deployer/orpc-utils`; package workspace config absent; root config fails on unrelated example
  project config). Not a code failure; primary runs after build/install.
- Scoped `bun check --no-script`:
    - `packages/auth`: ✓ **No type errors in 154 files**.
    - `packages/schema`: 15 errors in 12 files, all pre-existing unresolved
      `@deployer/contracts-common` imports (no H06 file errors).
    - `apps/api/shared`, `apps/api/tier/identity`, `apps/api/tier/bff`: checks report pre-existing
      unresolved `packages/contracts/runtime/**` module/type errors in this shared worktree (not H06
      files); re-run after primary builds/installs.
    - `apps/dashboard` pure H06 model files (`bun check --no-script --no-follow-imports` 8 files):
      ✓ no type errors; full dashboard/TSX check blocked by unbuilt workspace/JSX types (141 errors in
      8 touched TSX files, mostly missing package declarations; one pre-existing nullable guard error
      in `access-preview-panel.tsx` predates H06).
    - `packages/contracts/identity|bff` file check: blocked unresolved `@deployer/auth/authz/meta` /
      `@deployer/orpc-utils`; no H06-specific error identified.
    - `apps/cli` owned file check: 23 errors in 5 files, cascading from unresolved
      `@deployer/nest-effect` (`BffClient` untyped) and workspace dists; no H06 logic error
      identified beyond environment.
- No `bun lint`/build/install/tsc/turbo or root-wide suite run (resource rules). Formatting:
  `bun fmt <touched files>` run by each worker; SQL migrations formatted manually (no SQL parser).

## Blockers / primary follow-ups

1. Apply ownership registry + identity service barrel snippets (`table-ownership.ts`,
   `service/identity/index.ts`), then run schema ownership/service-barrel specs.
2. Remove stale literal allowlist entry (`literal-allowlist.ts:199`) and regenerate/trim; rerun
   dashboard coverage after other bundles settle.
3. Rebuild workspace packages (`bun install`/build pipeline) and regenerate BFF OpenAPI snapshot /
   SDK / API docs; then rerun scoped checks (`bun check --no-script`, `bun lint --no-script
--type-aware`) and blocked contract/CLI specs in a built worktree.
4. Approval wiring for runtime app high-risk actions remains primary/H01/H02 (owned paths
   untouched): add `APPROVAL_ACTION_POLICIES` entries and call `withActionApproval`/`requireAction`
   before mutations; consider upgrading `UserService.delete` from legacy `require` to
   `requireAction({ actionType:'user.delete', actionId:id, resourceHash: actionHash(...) })`.
5. Optional: carry organization id / `service_account` principal in signed actor claims
   (`packages/auth/src/server/actor-claim.ts`) and tenant ALS binding for direct service-account
   token requests (today require `x-organization-id`); service-account token `lastUsedAt` best-effort.
6. CLI caveats: BFF access scope enum uses `global` (CLI accepts `platform` alias); `service` scope is
   not a BFF access role scope; BFF access key rotate response omits identity's `rotated` old-key row
   (old expiry/overlap still enforced identity-side; new key `rotationEndsAt` not mapped on mint).
7. Pre-existing/environment failures not H06: schema `@deployer/contracts-common` missing types;
   shared/identity/bff unbuilt `packages/contracts/runtime/**`; dashboard/CLI/contract workspace dist
   resolution; concurrent H07 dashboard literal failures; BFF entities globals error observed earlier
   by worker G but resolved/passed in manager rerun.

## Commit plan

None — workers and manager never commit or push; primary integrates, validates and commits.
Suggested primary grouping if needed: schema/migrations + ownership; auth/authz evaluator +
identity/contracts; BFF/dashboard integration; CLI; integration doc.
