# G06 — Enterprise identity & access security: integration handoff

Bundle **G06** of the G-wave roadmap (`docs/feature-wave/G00-roadmap.md`): tenant-scoped
organization role bindings; SAML 2.0 SSO; SCIM 2.0 maturity; SSO production hardening and live
provider reload/status; account recovery and credential/session security.

Worktree `/Users/mathis/.local/share/opencode/worktree/gwave`, branch `gwave`. No manager or
worker committed or pushed. Files owned by other bundles were not reverted. Shared files are
**not** edited here; exact snippets for the primary are collected in the last section.

## Slots and tables

- Migration **0293** — `packages/schema/migrations/global/20261216005400_0293_organization_role_binding_hardening/migration.sql`
    - table `organization_role_binding` (existing; no new table): partial unique
      `organization_role_binding_org_wide_uidx` over `(organization_id, subject_type, subject_id, role, scope_type) WHERE scope_id IS NULL`;
      check `organization_role_binding_scope_coherence_check`; indexes `organization_role_binding_subject_idx`
      `(organization_id, subject_type, subject_id)` and `organization_role_binding_scope_idx`
      `(organization_id, scope_type, scope_id)`. Drizzle `organization.ts` mirrors all three.
- Migration **0294** — `packages/schema/migrations/global/20261216005500_0294_identity_sso_saml/migration.sql`
    - table `sso_providers`: `client_id`/`client_secret_sealed` nullable; adds `metadata_url`,
      `idp_entity_id`, `idp_sso_url`, `idp_slo_url`, `idp_certificate_pem`,
      `idp_certificates jsonb default []`, `sp_entity_id`, `name_id_format`, `attribute_mapping jsonb default {}`,
      `sign_requests`, `sp_private_key_sealed`, `want_assertions_signed`, `want_response_signed`.
      `kind` vocabulary widened to `oidc|oauth2|saml` in Drizzle/contracts (no SQL CHECK existed).
- Migration **0295** — `packages/schema/migrations/global/20261216005600_0295_scim_tenant_grants/migration.sql`
    - tables `scim_tokens`, `scim_users`, `scim_groups`: nullable `organization_id` FK to `organization(id)`
      ON DELETE CASCADE; global external_id unique indexes replaced by per-tenant partial uniques
      `(organization_id, external_id) WHERE organization_id IS NOT NULL AND external_id IS NOT NULL`
      plus legacy `external_id WHERE organization_id IS NULL AND external_id IS NOT NULL`;
      organization/user-name indices added.
- Migration **0296** — `packages/schema/migrations/global/20261216005700_0296_sso_hardening/migration.sql`
    - new tables (all declared in existing `packages/schema/src/global/identity/sso.ts`, so the schema
      barrel already re-exports them): `sso_domain_verifications` (domain unique, provider FK set null,
      token/record/status/attempts/error/checked/verified/createdBy), `sso_config_state`
      (`id='platform'`, revision bigint seed 0), `sso_provider_runtime_state` (runtime_id unique,
      service/node, loaded_revision, loaded_provider_ids jsonb, status loaded|reloading|failed|pending_restart,
      last_error, loaded_at).
- Slot **0297** — intentionally unused. Account recovery/throttle reuse existing `verification`,
  `auth_email_outbox`, `auth_email_deliveries`, `session`, `apikey`, `passkey`, `two_factor` tables.

### Ownership registry additions (primary applies — NOT edited by G06)

`packages/schema/src/ownership/table-ownership.ts` identity block:

```ts
sso_domain_verifications: 'identity',
sso_config_state: 'identity',
sso_provider_runtime_state: 'identity',
```

`packages/schema/src/service/identity/index.ts` (the service barrel test requires every owned table):

```ts
export {
    ssoConfigState,
    ssoDomainVerifications,
    ssoProviderRuntimeState,
} from '../../global/identity/sso'
```

Without these, `table-ownership.spec.ts` reports the three tables unclaimed and
`service-barrels.spec.ts` reports the identity barrel out of sync.

## What is real

### 1. Organization RBAC (tenant-scoped role bindings)

- Contracts: identity `organization.roleBindings` (`list`, `create`, `remove`, `effective`) and BFF
  `organizations.{roleBindings, roleBindingCreate, roleBindingRemove, effectiveAccess}`.
  Schemas cover subject `user|group|service`, role ladder `owner|admin|member|viewer`, scope
  `organization|project|environment|service` with scope-id coherence refine.
- Identity service/repository (`modules/organization/{organization-role-binding.rules.ts,
repositories/organization-role-binding.repository.ts, services/organization-role-binding.service.ts,
controllers/organization-role-binding.controller.ts}`): membership check on the target org,
  owner/admin rank ceiling (admin cannot grant/remove owner), scope target must belong to the same
  org (projects/environments/services verified), duplicate guard (partial unique + explicit find),
  scoped delete, audit `role-assigned`/`role-unassigned`.
- Effective access: pure `resolveEffectiveAccess` folds direct membership, direct user bindings,
  SCIM-group bindings (`scim_groups.members` contains user id) and service subject; scope
  inheritance organization → project → environment/service; highest rank wins; returns role,
  rank, permissions and sources. Callers may inspect self; inspecting another subject needs
  admin/owner. Cross-tenant and non-member reads/mutations are refused with typed errors.
- BFF forwards through `OrganizationsService`/controller with delegated access; dashboard
  organizations settings page mounts `RoleBindingsPanel` (list/create/remove/effective preview).
- Tests: `organization-role-binding.rules.spec.ts`, `organization-role-binding.service.spec.ts`,
  BFF `organization-role-binding.service.spec.ts`, schema
  `organization-role-binding-migration.spec.ts`, dashboard `role-bindings.spec.ts`.

### 2. SAML 2.0 SSO

- Schema/contracts: `kind='saml'`, nullable OAuth client fields, SAML provider fields; strict
  email-domain hostname schema; strict create/update refinements (SAML needs metadata URL or IdP
  entity+SSO URL+certificate, at least one signed requirement, SP key when signing requests; OAuth
  needs client id+secret and discovery or auth/token URLs). Probe body `{kind?, discoveryUrl?,
metadataUrl?}` and unified result carrying OIDC fields or SAML metadata.
- Identity SSO service/repository persist all fields, seal write-only `clientSecret`/`spPrivateKey`,
  never read secrets back (`hasClientSecret`, `hasSpPrivateKey`), derive SP metadata/ACS URLs from
  `NEXT_PUBLIC_API_URL`/`BASE_URL` (`/api/auth/sso/saml/<providerId>/metadata|acs`), validate SAML
  endpoints HTTPS + SSRF guard, fetch IdP metadata through the pinned-address SSRF guard and parse
  it with the bounded XML parser; provider view exposes `spMetadataUrl`, `acsUrl`, kind, certs.
- Auth runtime (`packages/auth/src/server/sso/saml-{xml,metadata,assertion,plugin}.ts`): bounded XML
  parser (rejects DTD/entities/oversized/deep input); metadata parser; SP metadata + AuthnRequest
  builder (optional RSA-SHA256 redirect signing); response/assertion validator requiring exactly
  one unencrypted assertion, RSA-SHA256/512 signatures (SHA-1/HMAC/unknown refused), SHA-256/384/512
  digests, enveloped transform only, single reference resolving to the signed element, certificate
  rotation list + validity, Conditions/SubjectConfirmation time (120s skew), Audience, Recipient,
  Destination, InResponseTo, issuer, NameID/attribute extraction, one-time request and assertion
  replay reservation through Better Auth verification store. Unsupported C14N/transforms refuse with
  typed `SsoSamlAdapterUnavailable` naming `xml-crypto`/`@node-saml/node-saml` (no new dependency).
- `buildSsoPlugin` splits SAML/OAuth configs, merges SAML endpoints into the genericOAuth plugin when
  mixed, supports SAML-only. Plugin endpoints: `GET /sso/saml/:providerId/metadata`,
  `GET|POST /sso/saml/:providerId/login`, `POST /sso/saml/:providerId/acs`; provider missing from
  the static runtime returns HTTP 409 typed `{code:'sso_provider_not_loaded', reason:'restart_required'}`.
  JIT/link user, role sync/demotion, session cookie.
- Dashboard sign-in branches SAML providers to browser navigation via `ssoSignInHref` (dashboard
  `/api` proxy → `/api/api/auth/sso/saml/:id/login`). Authentication settings form supports kind SAML,
  metadata probe/populate, all SAML fields, SP metadata/ACS display, hides OAuth fields.
- Tests: auth `saml-metadata.spec.ts`, `saml-assertion.spec.ts`, `saml-plugin.spec.ts`,
  `provider.spec.ts`, updated `mapping.spec.ts`; identity `sso.service.spec.ts`; dashboard
  `sso-status-model.spec.ts`, `sso-signin.spec.ts`.

### 3. SCIM 2.0 maturity

- Bounded compound filter parser (`scim.filter.ts`): `eq/ne/co/sw/ew/pr`, `and/or` precedence,
  parentheses, quoted escapes, booleans/numbers/nulls, `emails[...].value`, case-insensitive
  attrs/ops; limits 1024 chars / depth 8 / 64 tokens / 64 nodes; typed `ScimInvalid` 400
  `invalidFilter`; resource attr validation; evaluator/compiler; list endpoints filter user/group
  sets with accurate `totalResults`, 1-based `startIndex`, `count` clamped to 200.
- `scim.patch.ts`: validated PATCH envelope/operations; user pathless objects, active/userName/
  externalId/name/displayName/emails paths; group displayName/externalId/members
  replace/add/remove, `members[index]`, `members[value eq …]`, custom role extension; added PUT
  replace endpoints; unique collisions map to `ScimConflict` 409 `scimType: uniqueness`.
- Tenant scoping: nullable `organization_id` on tokens/mappings/groups; legacy NULL scope preserved;
  org token only sees/mutates its tenant rows; org token `createUser` ensures `organization_member`
  role `member`; org-scoped group roles validated against org ladder and synced to
  `organization_role_binding` (`subject_type='group'`, subject=group id, role, organization scope);
  platform-scoped groups keep legacy `authz_grants` bridge. Deprovision (PATCH active:false or
  idempotent DELETE) bans user, revokes SCIM grants, deletes sessions/API keys/passkeys/2FA,
  removes org bindings/memberships scoped to the token, prunes group membership; stale bindings
  revoked on group role clear/delete.
- Admin surface: `scimGroups.list`/`setRole` (`GET/PATCH /sso/scim-groups`, BFF mirror), SCIM token
  create accepts optional `organizationId` and views include it; authentication settings panel lists
  SCIM groups with org role selector (platform groups read-only) and organization-id token field.
- Tests: `scim.filter.spec.ts`, `scim.maturity.spec.ts`, `scim.admin.spec.ts`, schema
  `scim-migration.spec.ts`, BFF `identity-sso.scim.spec.ts`, dashboard `scim-groups-model.spec.ts`.

### 4. SSO production hardening & live provider reload

- Malformed email domains rejected at schema + service; domain ownership proof persisted in
  `sso_domain_verifications`: challenge (`_deployer-sso-verify.<domain>` TXT token
  `deployer-sso-verify=<hex>`), verify via `node:dns/promises.resolveTxt` with injectable resolver,
  attempts/lastError persisted, verified domains required before a provider may route them and
  exclusive to one provider; DNS failure returns typed `SsoDnsUnavailable` (`dependency_missing`
  naming DNS); mismatch returns `SsoDomainVerificationFailed`.
- Role ceiling: `superAdmin` never mappable; mapped/default roles must exist and rank strictly below
  actor platform rank (`SsoForbidden` naming ceiling). Mapping no longer forces `emailVerified: true`
  (explicit claim only; `requireVerifiedEmail` refusal); providers with role authority apply resolved
  role on every sign-in including demotion to `defaultRole ?? 'user'`; provider removal/disable
  deletes linked sessions/API keys, demotes roles and bumps authz epoch when role mappings existed.
- Revision/status: provider writes bump `sso_config_state.revision` in the same transaction; runtime
  states persisted in `sso_provider_runtime_state`; `deriveSsoRuntimeStatus` computes
  `current|pending_restart|reload_failed`, pending provider ids (including deletions) from persisted
  rows (old always-true timestamp code removed). Contracts/BFF expose `providers.status` and
  `providers.reload`; reload uses optional injected `SsoRuntimeReloaderPort`; without one it persists
  `pending_restart` and returns typed `{reloaded:false, status:'pending_restart', reason:'restart_required', lastError}` —
  never success. Dashboard displays status, reload button and honest typed refusal.
- Tests: identity `sso.runtime.spec.ts`, `sso.service.spec.ts` (domain gate/verify failure/DNS
  unavailable/role ceiling/status/reload fallback + fake reloader); auth mapping demotion tests.

### 5. Account recovery & credential/session security

- Forgot/reset: identity `security.passwordRecoveryStatus` (`GET /security/password-recovery/status`),
  `security.requestPasswordReset` (`POST .../request`), `security.confirmPasswordReset`
  (`POST .../reset`); BFF public `auth.recoveryStatus`, `auth.forgotPassword`, `auth.resetPassword`.
  Reset token stored in Better Auth-compatible `verification` row (`reset-password:<token>`), mail
  rendered via `renderPasswordResetEmail` and queued in `auth_email_outbox`; completion calls
  Better Auth `auth.api.resetPassword` (hash/policy/token consume/`revokeSessionsOnPasswordReset`)
  and removes remaining reset tokens + API keys. Response is account-agnostic; when mail transport
  is absent returns `delivery:'unavailable'` with `reason: 'mail_transport_missing: …'` and manual
  path, never claims delivered. Persisted attempt throttles in `verification`
  (`auth-throttle:<hash>`): forgot 5/15m email + 20/15m IP, reset 10/15m token; typed
  `PasswordRecoveryRateLimited` / `PasswordResetInvalid`.
- Dashboard public pages `/forgot-password` and `/reset-password`; sign-in links to forgot.
- 2FA/passkey reauth: `packages/auth/src/server/plugins/credentialGuard.ts` before-hook requires fresh
  passkey step-up (`hasStepUp`) for `/two-factor/disable`, `/two-factor/generate-backup-codes`,
  `/passkey/delete-passkey`; last-passkey guard refuses removing the only passkey (`LAST_PASSKEY`),
  missing reauth `REAUTH_REQUIRED`. Dashboard 2FA disable/regenerate dialogs collect current password
  (Better Auth requirement) and surface step-up; passkeys panel requires passkey verification before
  removal, disables removal when only one passkey, surfaces typed errors. Auth rate-limit rules fixed
  (`/request-password-reset`, reset/verify/change-email/2FA/passkey paths); reset hook audit
  `password-changed` via `onPasswordReset`; `revokeSessionsOnPasswordReset: true`.
- Admin revoke-all-sessions: BFF `access.users.revokeAllSessions` (`POST /access/users/{id}/sessions/revoke-all`)
  forwarding existing identity `user.revokeSessions` (step-up/outrank enforced identity-side); dashboard
  user detail + person actions with capability/step-up gating.
- Invitation resend/rate-limit: identity `invitation.resend` (`POST /invitations/{id}/resend`) and
  organization `organization.invitations.resend` (`POST /organizations/{orgId}/invitations/{invId}/resend`);
  BFF mirrors (`access.invitations.resend`, `organizations.invitationResend`). Resend rotates token
  (old invalid), extends expiry, re-queues outbox with `refresh: true`, reports honest
  `emailDelivered`/`emailReason`; persisted cooldown 60s, per-invite 5/h and per-inviter 10/h via
  `AttemptThrottle`; preview/accept attempts throttled (30/5m, 10/5m token hash). Platform invitation
  resend capability/rank checks kept; organization resend admin/rank tenant-scoped.
- Email-change verification proof gap: BFF `auth.recoveryStatus` returns mail transport state and
  `emailChangeAvailable`; profile panel disables Change email and shows typed unavailable reason
  when no transport exists (never offers a flow that cannot send).
- Tests: auth `credentialGuard.spec.ts`; identity `password-recovery.service.spec.ts`,
  `identity-attempt-throttle.service.spec.ts`, `invitation.service.spec.ts`,
  `organization-invitation.service.spec.ts`; BFF `auth-recovery.service.spec.ts`,
  `access-directory.service.spec.ts`, `access-resend.service.spec.ts`, `organizations.service.spec.ts`;
  dashboard `recovery-model.spec.ts`, `person-model.spec.ts`.

## Shared-file integration snippets (primary applies later)

### 1. Schema ownership + service barrel

See "Ownership registry additions" above. New tables live in existing `sso.ts`, so
`packages/schema/src/global/identity/index.ts` needs no edit. No migration for slot 0297.

### 2. Shared SSO boot loader (`apps/api/shared/src/config/auth/sso.ts`)

Current loader maps every row as OAuth and opens a non-null secret; SAML rows will throw or be
skipped at boot until updated. Replace the loop with kind branching, metadata-aware config, and
runtime-state reporting:

```ts
import {
    defaultSamlSpEntityId,
    openSsoSecret,
    type SsoProviderConfig,
} from '@deployer/auth/server'
import { eq } from 'drizzle-orm'
import {
    ssoConfigState,
    ssoProviderRuntimeState,
    ssoProviders,
} from '@deployer/schema/global/identity/sso'

// inside the loop:
if (row.kind === 'saml') {
    const certs = [row.idpCertificatePem, ...row.idpCertificates].filter(
        (c): c is string => c !== null && c.trim() !== ''
    )
    const baseRaw = (
        process.env.NEXT_PUBLIC_API_URL ??
        process.env.BASE_URL ??
        ''
    ).replace(/\/+$/, '')
    const authBase =
        baseRaw === ''
            ? ''
            : baseRaw.endsWith('/api/auth')
              ? baseRaw
              : `${baseRaw}/api/auth`
    providers.push({
        providerId: row.providerId,
        name: row.name,
        kind: 'saml',
        metadataUrl: row.metadataUrl ?? undefined,
        idpEntityId: row.idpEntityId ?? undefined,
        idpSsoUrl: row.idpSsoUrl ?? undefined,
        idpSloUrl: row.idpSloUrl ?? undefined,
        idpCertificatePem: row.idpCertificatePem ?? undefined,
        idpCertificates: certs.slice(1),
        spEntityId: row.spEntityId ?? defaultSamlSpEntityId(row.providerId),
        ...(authBase === ''
            ? {}
            : {
                  acsUrl: `${authBase}/sso/saml/${encodeURIComponent(row.providerId)}/acs`,
              }),
        nameIdFormat: row.nameIdFormat,
        attributeMapping: row.attributeMapping,
        signRequests: row.signRequests,
        ...(row.spPrivateKeySealed === null
            ? {}
            : {
                  spPrivateKey: openSsoSecret(
                      platformSecret,
                      row.spPrivateKeySealed
                  ),
              }),
        wantAssertionsSigned: row.wantAssertionsSigned,
        wantResponseSigned: row.wantResponseSigned,
        scopes: row.scopes,
        emailDomains: row.emailDomains,
        groupClaim: row.groupClaim,
        roleMappings: row.roleMappings,
        ...(row.defaultRole === null ? {} : { defaultRole: row.defaultRole }),
        jitProvisioning: row.jitProvisioning,
    })
} else {
    if (row.clientId === null || row.clientSecretSealed === null) continue
    providers.push({
        providerId: row.providerId,
        name: row.name,
        kind: row.kind,
        ...(row.discoveryUrl === null
            ? {}
            : { discoveryUrl: row.discoveryUrl }),
        ...(row.authorizationUrl === null
            ? {}
            : { authorizationUrl: row.authorizationUrl }),
        ...(row.tokenUrl === null ? {} : { tokenUrl: row.tokenUrl }),
        ...(row.userInfoUrl === null ? {} : { userInfoUrl: row.userInfoUrl }),
        clientId: row.clientId,
        clientSecret: openSsoSecret(platformSecret, row.clientSecretSealed),
        scopes: row.scopes,
        emailDomains: row.emailDomains,
        groupClaim: row.groupClaim,
        roleMappings: row.roleMappings,
        ...(row.defaultRole === null ? {} : { defaultRole: row.defaultRole }),
        jitProvisioning: row.jitProvisioning,
    })
}

// after reading rows, record what this runtime loaded (boot state):
const [config] = await database
    .select({ revision: ssoConfigState.revision })
    .from(ssoConfigState)
    .where(eq(ssoConfigState.id, 'platform'))
    .limit(1)
const revision = config?.revision ?? 0
const runtimeId = `${process.env.SERVICE_NAME ?? 'identity'}:${process.pid}`
await database
    .insert(ssoProviderRuntimeState)
    .values({
        runtimeId,
        service: process.env.SERVICE_NAME ?? 'identity',
        nodeId: process.env.NODE_ID ?? null,
        loadedRevision: revision,
        loadedProviderIds: providers.map((p) => p.providerId),
        status: 'loaded',
        lastError: null,
        loadedAt: new Date(),
    })
    .onConflictDoUpdate({
        target: ssoProviderRuntimeState.runtimeId,
        set: {
            loadedRevision: revision,
            loadedProviderIds: providers.map((p) => p.providerId),
            status: 'loaded',
            lastError: null,
            loadedAt: new Date(),
            updatedAt: new Date(),
        },
    })
```

Known limitation: a SAML row stored with only `metadataUrl` (no explicit IdP fields/certs) still
needs metadata fetched+merged before `assertSamlProviderConfig`; either require explicit fields at
save time (current probe populates them) or add a shared helper that calls the identity discovery
fetcher. Record it as a follow-up if metadata-only rows are expected at boot.

### 3. Auth plugin wiring for SAML audit (optional)

`packages/auth/src/server/auth/auth.ts` already calls `buildSsoPlugin(options.sso)`; the new
`buildSsoPlugin` splits SAML/OAuth and returns a plugin in both cases. To pass the audit sink:

```ts
// AuthFactoryOptions
readonly ssoAudit?: SamlPluginOptions['audit']
// plugin tuple
...(options.sso === undefined || options.sso.length === 0
    ? []
    : [buildSsoPlugin(options.sso, { audit: options.ssoAudit })]),
```

Prompt follow-up: `apps/api/tier/identity/src/modules/sso/sso.module.ts` still constructs
`new SsoService.live(repository)` with the default no-reloader path, so `providers.reload` returns
typed `restart_required`. If a real live reloader is added later (shared auth module + mutable
http-edge handler), construct the service with an `SsoRuntimeReloaderPort`; until then this is the
documented honest degraded path.

### 4. Zero-input GET contract test additions (optional coverage)

New empty-query GETs (`ssoProviderStatusContract`, `bffSsoProviderStatusContract`) use
`z.object({}).optional()`; `ssoDomainListContract`/`bffSsoDomainListContract` use `.optional()`.
Add to:

- `packages/contracts/identity/modules/zero-input-get.spec.ts`:

```ts
import { ssoDomainListContract, ssoProviderStatusContract } from './sso/crud'
{ name: 'ssoProviderStatusContract GET /sso/providers/status', contract: ssoProviderStatusContract },
{ name: 'ssoDomainListContract GET /sso/domains', contract: ssoDomainListContract },
```

- `packages/contracts/bff/modules/zero-input-get.spec.ts`:

```ts
import { bffSsoDomainListContract, bffSsoProviderStatusContract } from './identity/identity-sso'
{ name: 'bffSsoProviderStatusContract GET /identity-sso/providers/status', contract: bffSsoProviderStatusContract },
{ name: 'bffSsoDomainListContract GET /identity-sso/domains', contract: bffSsoDomainListContract },
```

(The existing specs pass unchanged; this is coverage, not a gate failure.)

### 5. Generated artifacts / gates (primary)

- Regenerate BFF OpenAPI snapshot: `apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json` and SDK
  (`packages/sdk/src/generated/*`) and doc reference (`apps/doc/content/docs/reference/api/identitySso.mdx`,
  identity/organization/access docs) after new BFF procedures: SSO providers status/reload, SSO
  domains CRUD/verify, SCIM groups list/setRole, organization role-bindings/effective-access,
  organization invitation resend, auth recovery (status/forgot/reset), access user revoke-all and
  invitation resend.
- Dashboard route registry: new `route.info.ts` for `/forgot-password` and `/reset-password`
  require regenerating `apps/dashboard/src/routes/index.ts` via declarative routing build.
- Dashboard literal-copy gate: new visible English literals live in
  `app/(app)/settings/authentication/page.tsx`, `_components/sso-domains-panel.tsx`,
  `_components/sso-runtime-panel.tsx`, `_components/scim-groups-panel.tsx`,
  `app/(app)/organizations/_components/role-bindings-panel.tsx`, plus new `.ts` copy modules
  (`domains/identity-security/recovery-copy.ts`, `domains/access/models/security-actions-copy.ts`,
  `domains/organizations/models/invitation-actions-copy.ts`, `domains/identity-sso/models/scim-groups-model.ts`,
  `domains/identity-sso/models/sso-status-model.ts`). Regenerate/extract per D10 ratchet; no
  catalog/allowlist edits were made by G06.
- Platform audit mapper: `/identity-sso/scim-groups/{id}` falls back to `<resource>.mutation`
  unless a named rule is added; optional.
- `apps/api/tier/identity/src/route-guards.spec.ts` allowlist includes the three public recovery
  procedures; `authz-declarations.spec.ts` registers `RecoveryController` and
  `OrganizationRoleBindingController` (both edited in-tree inside identity's own test specs).
- No shared contract barrels, app module registrations, or bff module registrations were edited by
  G06; extending existing modules sufficed (`OrganizationDomainModule`, `SsoDomainModule`,
  `ScimDomainModule`, `UserDomainModule`, `RoleDomainModule`, `IdentitySsoModule`,
  `OrganizationsModule`, `AuthSessionModule`, `AccessModule`).

## Degraded paths and typed refusals

- **SAML startup/loader**: until shared loader snippet is applied, SAML rows are not registered in
  the auth runtime; provider-not-loaded SAML login/ACS returns HTTP 409 typed
  `sso_provider_not_loaded` with `reason: 'restart_required'` — never a fake login.
- **SAML XML DSig**: unsupported canonicalization/transforms/weak algorithms refused with
  `SsoSamlAdapterUnavailable` naming `xml-crypto`/`@node-saml/node-saml`; no new XML dependency.
- **Live reload**: default `providers.reload` persists `pending_restart` runtime state and returns
  `reloaded:false, reason:'restart_required'` with the error; the dashboard displays restart required,
  never success.
- **Mail transport**: `PasswordRecoveryService`/`EmailOutboxService` return
  `mail_transport_missing: smtp_not_configured|misconfigured…` and `delivery:'unavailable'` with
  manual path; never `sent`/`delivered:true` without transport. Email-change UI disabled when
  unavailable.
- **DNS verification**: DNS resolution failure returns `SsoDnsUnavailable` (`dependency_missing`),
  records failed attempt; mismatch returns `SsoDomainVerificationFailed`.
- **Rate limits**: persisted throttle refusals use typed conflict domain errors with
  `retryAfterSeconds` (password recovery, invitation preview/accept/resend, org invitation resend).
- **Last passkey / reauth**: `LAST_PASSKEY` and `REAUTH_REQUIRED` Better Auth API errors; last
  passkey removal also disabled in UI.
- **Provider remove/disable**: deprovisions linked accounts (sessions/API keys deleted, SSO-mapped
  roles demoted to `user`, authz epoch bumped) in the same transaction as removal/disable.

## Validation actually run (targeted; no root-wide checks)

- `packages/auth`: `bun --bun vitest run src/server/sso/{mapping,sealing,saml-metadata,saml-assertion,saml-plugin,provider}.spec.ts src/server/plugins/credentialGuard.spec.ts src/server/auth/auth.spec.ts`
  → 8 files, 94 tests passed.
- `packages/schema`: `bun --bun vitest run src/global-migrations.spec.ts src/global/identity/{organization-role-binding-migration,scim-migration}.spec.ts src/global/project/organization-migration.spec.ts`
  → 4 files, 35 tests passed.
- `apps/api/tier/identity`: targeted specs `organization-role-binding.rules.spec.ts`,
  `organization-role-binding.service.spec.ts`, `organization-invitation.service.spec.ts`,
  `sso.service.spec.ts`, `sso.runtime.spec.ts`, `scim.filter.spec.ts`, `scim.maturity.spec.ts`,
  `scim.service.spec.ts`, `scim.admin.spec.ts`, `password-recovery.service.spec.ts`,
  `invitation.service.spec.ts`, `identity-attempt-throttle.service.spec.ts`,
  `authz-declarations.spec.ts` → all passed.
  `route-guards.spec.ts` has 3/4 passing; the one failure is from another bundle's untracked
  `modules/runtime-app/runtime-app.controller.ts` (`identityDomainAppContract.context/.organization`
  without `requireAuth`), not G06 files.
- `apps/api/tier/bff`: `organization-role-binding.service.spec.ts`, `organizations.service.spec.ts`,
  `auth-recovery.service.spec.ts`, `access-directory.service.spec.ts`,
  `access-resend.service.spec.ts`, `access-credentials.service.spec.ts`,
  `identity-sso.scim.spec.ts`, `authz-declarations.spec.ts` → all passed (51 tests total).
- `apps/dashboard`: `role-bindings.spec.ts`, `sso-status-model.spec.ts`,
  `recovery-model.spec.ts`, `person-model.spec.ts`, `scim-groups-model.spec.ts`,
  `sso-signin.spec.ts` → all passed (43 tests total).
- `packages/contracts/identity` + `packages/contracts/bff` `zero-input-get.spec.ts` → passed
  (4 and 13 tests).
- Gate scripts: `check-contract-errors.ts` OK (1965 procedures); `check-access-requirements.ts` OK
  (47 legacy exceptions); `check-service-surface-parity.ts` OK. `check-contract-implementations.ts`
  reports one pre-existing unrelated failure (`service-observability.service.ts` runtime logs
  contract served by node-agent), not G06.
- Formatting: `bun x prettier --write` on 158 touched G06 files (SQL migrations excluded by
  prettier parser; not a TS file).
- `table-ownership.spec.ts`/`service-barrels.spec.ts` currently fail only for unclaimed tables
  from other bundles plus G06's three new SSO tables; primary applies the ownership + service
  barrel snippets above. Dashboard `coverage.spec.ts` failures are dominated by other bundles' new
  literals; G06 added ~105 residual strings listed in the generated snippets to extract.
