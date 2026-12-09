# B01 — Tenancy core: integration handoff

Status: in progress. This file collects the exact edits that must be applied to
shared files B01 does not own, plus the tenancy boundary requirements that other
workstreams must preserve.

## 1. Shared files to edit (do not let B01 edit these in-tree)

### 1.1 `packages/nest/schema/src/ownership/table-ownership.ts`

Add the new tables to the identity block, and make `organization_member` readable
by every tier that resolves a tenant boundary.

```ts
    // ── organizations (multi-tenancy; migrations 0119–0121) ────────────────
    organization: 'identity',
    organization_member: 'identity',
    organization_invitation: 'identity',
    organization_role_binding: 'identity',
```

Until this lands, `packages/nest/schema`'s ownership spec fails with:

```
These tables exist but no service owns them:
  ingress_lane_publications
  organization
  organization_invitation
  organization_member
  organization_role_binding
  traffic_policy_reports
```

The first and last entries belong to concurrent workstreams; the four organization
tables are B01's and are fixed by the snippet above.

If project/runtime/bff read memberships directly (they do in the tenant resolver):

```ts
    {
        table: 'organization_member',
        writer: 'identity',
        readers: ['project', 'runtime', 'bff'],
        reason: 'Every tier that scopes a query by the caller’s organization must read the membership row to prove the caller belongs to it; identity is the only writer.',
    },
```

### 1.2 `packages/contracts/bff/index.ts`

Four additive edits:

```ts
import { organizationsContract } from './modules/organizations'
...

type BffContractShape = {
    ...
    organizations: typeof organizationsContract
    ...
}

export const bffContract: BffContractShape = oc.router({
    ...
    organizations: organizationsContract,
    ...
})

export * from './modules/organizations'
```

### 1.3 `apps/api/tier/bff/src/bff.module.ts`

```ts
import { OrganizationsModule } from './modules/organizations/organizations.module'
...

export class BffModule extends createModuleContext({
    imports: [
        ...
        OrganizationsModule,
    ],
}) {}
```

### 1.3a Dashboard organization client (temporary)

Because the BFF contract index is not composed yet, `apps/dashboard/src/lib/orpc/organizations.ts`
builds a dedicated `OpenAPILink`/`createORPCClient` for
`@deployer/bff-contracts/modules/organizations` at the same `/api` origin. After
the `packages/contracts/bff/index.ts` edit lands and `pkg-build` emits the module
declaration, the hooks can move to `orpc.organizations.*` and this file can be
deleted. Until then, a production `next build` may need the index edit for the
declaration to exist; the Bun type-check resolves the source subpath.

### 1.4 Dashboard shell/nav (global registries)

`apps/dashboard/src/lib/nav.ts` — add an ADMIN entry and a palette entry. Do not
reuse an existing go-to key.

```ts
{
    href: '/organizations',
    label: 'Organizations',
    icon: Building2,
    description: 'Tenants, memberships and organization invitations',
},
```

`apps/dashboard/src/components/shell/header.tsx` — mount the switcher in the right
cluster (next to `ConsoleNodeChip`):

```tsx
<OrganizationSwitcher className="mr-1 hidden md:inline-flex" />
```

Mobile: mount the same component in `nav-drawer.tsx` or the rail if the switcher
must be reachable below `md`.

## 2. Migration slots

B01 owns 0119, 0120, 0121 only:

- `20261209200000_0119_organization` — organization, member, invitation, role
  binding, `session.active_organization_id`, default org + `app_config` pointer.
- `20261209203000_0120_tenant_columns` — `organization_id` on the tenant roots
  (`projects`, `groups`, `services`, `environments`, `deployments`,
  `variable_groups`, `environment_variables`, `api_keys`) plus a nullable
  `apikey.organization_id`, with backfill from the default org / parent rows.
- `20261209210000_0121_tenant_constraints` — membership backfill, API-key
  organization column, parent-propagating triggers, `NOT NULL` + FKs + indexes.

Do not add 0122+.

The Drizzle table definitions were also updated in-tree (additive columns on the
existing `global/project/*` and `global/runtime/deployment.ts` files). No
integration edit is needed for those.

## 3. Tenant-boundary requirements (P08 handoff — runtime observability)

These are B01 isolation requirements even though the files live in the runtime
service. They must be enforced in addition to any capability gate:

- Logs / `exploreLogs`: FIXED by the program manager in commit `c8f415ffe`
  (`observability.controller.ts` resolves the service's project and asserts
  READ_ROLES before reading). Do not duplicate or revert that fix.
- Metrics reads and metric streams: still need the same project/tenant gate. A
  cross-organization service must fail before any frame is emitted.
- `apps/api/tier/runtime/src/modules/observability/controllers/docker.controller.ts:147-168`
  (`container:read`): this is a platform-scope capability, not a tenancy check.
  Add an organization-membership check on the service's `organization_id`.
- `ContainerTenancy` (currently applied to `inspect` / `filesystem`): extend it to
  `logs.list` and `streams.logs` (and metrics streams), scoping by the service's
  `organization_id`, never by a caller-supplied id.

A caller must not read another organization's service logs or metrics, and a
refused service lookup must not fall through to data.

### Trust boundary (v1)

The dashboard selects an organization with the `deployer.organization` cookie; the
BFF forwards it to peers as `x-organization-id`. Project/runtime repositories use
the forwarded id as a row filter. This is an edge-trust model: the BFF is the only
public ingress, and the identity service validates membership on every organization
mutation/read it serves. A signed organization claim (or a membership check in the
tenant edge) is the follow-up that makes the cookie non-forgeable. Until then, the
existing project owner/collaborator ACL still applies inside the selected org.

## 4. Access-audit fixes applied in-tree

These are identity-surface fixes from the P02 audit, applied by B01 because they
sit in the same identity tier:

- **P0 — role PATCH defaults**: `packages/contracts/identity/modules/role/crud.ts`
  now exports `rolePatchBodySchema` with every field optional and **no defaults**;
  `roleUpdateContract` uses it instead of `roleBodySchema.omit({name}).partial()`.
  A label-only PATCH can no longer inject `rank: 0`, `scope: 'global'`,
  `resourceId: null`, `description: null`. Regression spec:
  `apps/api/tier/identity/src/modules/role/role-update-contract.spec.ts`.
- **P1 — API-key step-up**: `create`, `rotate` and `revoke` in
  `api-key.service.ts` call `StepUpService.assertCritical()` and map refusal to
  `ApiKeyForbidden`; list/rename do not require step-up. The same service stamps
  `organization_id` from the active tenant on creation.
- **P1 — admin `user.delete`**: now calls `users.revokeCredentials(id)` before
  `users.delete(id)`, matching `deleteSelf`.

## 5. P09/P10 audit handoff (outside B01 file ownership)

These are not B01 tenancy-core fixes. Do not duplicate the already-fixed role
`.partial()`, API-key step-up, or runtime log-read items.

- **Impersonated sessions can mutate credentials.**
  `apps/dashboard/src/app/(app)/settings/hooks.ts:121,143,199,213,383,391` call
  Better Auth directly (add passkey, change email, disable 2FA, mint backup
  codes), bypassing the oRPC read-only impersonation guard. Enforce read-only at
  the auth endpoint or hide/disable those panels for impersonated sessions.
- **Account-deletion cascade is understated.**
  `apps/dashboard/src/app/(app)/settings/account/_components/data-panel.tsx:55,97`
  says only account/sessions/API keys. Deleting a user cascades `groups.owner_id`,
  `projects.owner_id`, `service_environments.created_by`, environment variables
  and templates. Either refuse deletion while the user owns resources (B01 adds
  the identity guard), transfer ownership first, or state the full cascade and
  require typed confirmation in the UI.
- **2FA disable / backup codes require a password.** `settings/hooks.ts:244-262`
  call Better Auth with `{}`; Better Auth 1.7.30 requires the password, and the
  error renders behind the modal. Send the password and surface the error.
- **GitHub manifest state is a placebo.**
  `apps/api/tier/fleet/src/modules/github/github-account.controller.ts:352,398,411-421`
  generates `state` but never stores/validates it. Store a nonce and validate it
  on callback before persisting an app.
- **Secret-provider `keys` / `status` need a read permission.**
  `apps/api/tier/bff/src/modules/secrets-providers/**` controller and
  `apps/api/tier/runtime/src/modules/secrets-providers/controllers/secrets-providers.controller.ts:95-118`
  currently require only `requireAuth`; any session can list key names and force
  credential use.

## 6. Expected failures until integration

- `packages/nest/schema` ownership spec: the four organization tables are
  unclaimed (plus two concurrent tables from other workstreams).
- `apps/api/tier/bff/src/orpc/http-surface.spec.ts`: the organizations
  controller serves 17 routes that `bffContract` does not declare until the
  `packages/contracts/bff/index.ts` edit lands. The exact list is
  `GET/POST/PATCH/DELETE /organizations…`, including `switch`, `leave`,
  `transfer`, `members`, and `invitations`.
- The BFF organizations module is not loaded at runtime until
  `apps/api/tier/bff/src/bff.module.ts` imports it; the dashboard's organization
  pages will 404 against a running BFF until then.
- The dashboard switcher and nav entry are not visible until
  `nav.ts`/`header.tsx` are edited.

## 7. Better Auth organization plugin

B01 does not register `better-auth/plugins/organization`; the org layer is
bespoke (identity service owns membership and invitations). `session.active_organization_id`
is a plain column. If a later wave wants the plugin, its `modelName` mapping must
match the tables and the auth schema spread; that is a deliberate follow-up, not
part of B01.
