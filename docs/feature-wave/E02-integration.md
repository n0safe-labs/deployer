# E02 integration — project lifecycle

## Status + scope

- **Bundle:** E02 (transfer ownership; archive/restore with default exclusion;
  copy-link invitations that replace the false “Invitation sent”).
- **Worktree / branch:** `/Users/mathis/.local/share/opencode/worktree/dwave`,
  branch `dwave`.
- **Commits:** none by the bundle. Everything is uncommitted in the shared
  worktree. The primary commits.
- **Workers:** A1 (schema + migrations + project contracts), A2 (project tier),
  B (BFF contracts + services/controllers), C (dashboard domain + pages).
- **Slots:** migrations **0212–0214**.
- **New tables:** `project_invitation`, `project_transfer_offer`.
- **New dashboard domain:** `apps/dashboard/src/domains/projects/**`.
- **Shared-worktree overlap:** E03 (environment pause/clone/matrix) is editing
  the same project-tier files concurrently (`project.service.ts`,
  `project.repository.ts`, `project.entity.ts`, `project.controller.ts`,
  `packages/contracts/project/modules/project/index.ts`, `environments/*`).
  The diffs in those files contain both bundles' work; split the commit by
  feature hunk, not by whole file.

The runtime deploy/scale guard is **not** in this bundle's owned paths. Until
the primary applies the snippet in “Integration snippets → Runtime archived
guard”, archiving hides the project and refuses project-tier writes, invites
and transfers, but a direct runtime deploy/scale call can still proceed. The
dashboard copy makes no claim otherwise.

## Feature 1 — ownership transfer is an offer, accepted by the target

### Real behaviour

1. `GET /projects/{id}/transfer/preview?userId=…` returns
   `projectTransferPreview`: the current owner (`owner` → `maintainer`), the
   target (current role → `owner`, required role `maintainer`), per-side
   capability gains/losses, the plan and seat usage/limit, and the billing
   attribution note. `canTransfer` is false with a `refusal` code when the
   hand-over cannot proceed.
2. `POST /projects/{id}/transfer` (owner only) freezes that preview onto a
   pending `project_transfer_offer` for **7 days**. Ownership does **not** move
   here. One pending offer per project (partial unique index).
3. `GET /projects/{id}/transfer` returns the live offer (`offer: null` when
   none); an expired pending row is lazily resolved to `expired`.
4. `POST /projects/transfers/{transferId}/accept` (target only) re-proves every
   condition **under lock** in one transaction: offer pending and unexpired,
   caller is `to_user_id`, project still owned by `from_user_id`, project not
   archived, target still a collaborator at `maintainer` or above. It then moves
   `projects.owner_id`, promotes the target's membership row to `owner`, replaces
   the previous owner's row with `maintainer` (a hand-over is not an eviction),
   stamps the offer `accepted`, writes the `project.ownerTransferred` outbox row,
   emits `projectOwnershipTransferred` and records the activity.
5. `POST /projects/transfers/{transferId}/decline` (target only) resolves the
   offer as `declined`; `DELETE /projects/{id}/transfer` (owner only) cancels it.

### Refusals (stable message prefixes; classes in `project.errors.ts`)

| Prefix                                                                          | Kind      | When                                                        |
| ------------------------------------------------------------------------------- | --------- | ----------------------------------------------------------- |
| `TRANSFER_NOT_OWNER:`                                                           | forbidden | preview refusal code `NOT_OWNER`; offer/cancel by non-owner |
| `TRANSFER_TARGET_NOT_MEMBER:`                                                   | conflict  | target has no membership (or is already the owner)          |
| `TRANSFER_TARGET_ROLE_TOO_LOW:`                                                 | conflict  | target is below `maintainer`                                |
| `PROJECT_ARCHIVED:`                                                             | conflict  | project archived (preview code `PROJECT_ARCHIVED`)          |
| `TRANSFER_PENDING:`                                                             | conflict  | a live offer already exists                                 |
| `TRANSFER_OFFER_NOT_PENDING:` / `TRANSFER_EXPIRED:` / `TRANSFER_OWNER_CHANGED:` | conflict  | accept against a resolved, stale or re-owned offer          |
| `TRANSFER_FORBIDDEN:`                                                           | forbidden | accept/decline by someone who is not the target             |

### Files

- Contracts: `packages/contracts/project/modules/project/collaborators/transfer.ts`,
  `transfer.schema.ts`, `collaborators/index.ts`,
  `modules/project/index.ts`.
- Service: `apps/api/tier/project/src/modules/project/services/project/project.service.ts`
  (`previewTransfer`, `offerTransfer`, `getTransferOffer`, `acceptTransfer`,
  `declineTransfer`, `cancelTransfer`, pure `buildTransferPreview`),
  `repositories/project.repository.ts` (`createTransferOffer`,
  `acceptTransferOffer`, `resolveTransferOffer`), `project.entity.ts`
  (`assertCanArchive`, `roleRank`), `controllers/project.controller.ts`.
- BFF: `packages/contracts/bff/modules/projects.ts` (`projects.ownership.*`),
  `apps/api/tier/bff/src/modules/projects/{controllers,services}/…`.
- Dashboard: `apps/dashboard/src/domains/projects/components/project-transfer-panel.tsx`,
  mounted by `apps/dashboard/src/app/(app)/projects/[projectId]/page.tsx`.

### Policy (documented, not silent)

Ownership moves **only when the target accepts**. An owner cannot silently hand
over a project. The target must already be a `maintainer`; a lower role is a
typed refusal, not an implicit promotion. The offer carries the preview the
owner saw, and acceptance re-checks the live state rather than trusting it.

## Feature 2 — archive / restore with default exclusion

### Real behaviour

- `POST /projects/{id}/archive` (owner only) stamps `metadata.archivedAt` with
  a server timestamp (no column, by existing design), emits `projectUpdated`
  with `changedFields: ['archivedAt']`, records the activity, and returns the
  updated project plus `stops`. Archiving an archived project is
  `PROJECT_ARCHIVED`; restoring a live one is `PROJECT_NOT_ARCHIVED`.
- `POST /projects/{id}/restore` (owner only) clears the stamp.
- `project.list` excludes archived projects **by default**. The new
  `filter.archived` boolean is the explicit opt-in: `false` (the default the
  BFF always sends) asks for live projects, `true` for archived only. The
  repository reads the expression `metadata->>'archivedAt'`; migration 0214
  indexes that expression. Owner-plan reads continue to count live projects
  only (the plan's `projects` cap already excludes archived).
- Every non-read access check refuses an archived project with
  `PROJECT_ARCHIVED: this project is archived. Restore it before changing it.`
  (`assertProjectAccess` / `assertProjectAccessWithRole` gained
  `allowArchived`, used only by archive/restore themselves). Reads continue to
  work: detail, members, activity and history remain reachable.
- `stops` is honest **today**: the project is hidden from default lists,
  project settings/invitations/ownership transfers are refused, and running
  workloads are **not** stopped automatically. Once the runtime guard below is
  wired, add `'New deploys are refused'` and `'Scale operations are refused'`
  to `ARCHIVE_STOPS` and the dashboard `ARCHIVE_CONSEQUENCES` in the same
  change; do not claim them before the guard exists.

### Files

- Migration: `packages/schema/migrations/global/20261216000300_0214_project_archived_index/migration.sql`.
- Contracts: `modules/project/archive.ts`, `restore.ts`, `list.ts`;
  `packages/contracts/bff/modules/projects.ts`.
- Service: archive/restore methods + `isProjectArchived`/`ProjectArchived`;
  `LIVE_PROJECTS_CONDITION` and `archivedFilterResolver` in the repository.
- Dashboard: `project-archive-panel.tsx` and the archived banner on the
  project page.

### Deploy / scale gap (must be wired by the primary)

The project tier owns only the project module; the runtime deployment service
reads the project through the shared `ProjectAccessService`, which today
returns `{id, ownerId}` and therefore cannot see the archive stamp. Apply the
snippet below **before** treating “archive stops deploys” as complete.

## Feature 3 — copy-link invitations replace “Invitation sent”

### Real behaviour

- `POST /projects/{projectId}/invitations` body `{ email, role }` (project
  admin/owner) resolves the target user, applies the grant/rank guard and the
  seat ceiling (collaborators + other pending unexpired invitations against
  `plan.entitlements.seats - 1`), then mints a 32-byte random token, stores only
  its SHA-256 hash, and returns the **raw token exactly once**:
  `{ invitation, token, acceptPath: "/projects/invitations/<token>",
delivery: { method: "link", mailSent: false, note } }`.
  No collaborator row is written, no event is emitted, **no email is sent**.
  A lapsed pending row is marked revoked before the insert, so an expired link
  never blocks a fresh invitation to the same address (the partial unique index
  only exempts accepted/revoked rows).
- `GET /projects/{projectId}/invitations` lists pending, unexpired invitations
  (never a token). `DELETE …/invitations/{invitationId}` revokes one; the token
  stops resolving immediately.
- `GET /projects/invitations/{token}` is public: an unknown token is a 404
  (`INVITATION_UNKNOWN`, no token echoed, no invented project/email/role); an
  expired/accepted/revoked token returns the invitation's real fields with
  `valid: false` and its reason.
- `POST /projects/invitations/{token}/accept` (signed in) checks the token is
  pending and unexpired, the project is not archived, and the caller's email
  matches; then one transaction locks the project row, recounts seats excluding
  this invitation, inserts the membership with the invited role/permissions,
  stamps acceptance, emits `projectCollaboratorInvited` and records
  `member_added`. Already a member → stamp only, no second grant.
- TTL 7 days, single use, revocable.
- Mail is not configured as a delivery channel: the response says
  `mailSent: false`, and the dashboard says “No email was sent. Copy this link
  and share it — it is single-use and expires <time>.”

### Refusals

`INVITATION_EXPIRED:`, `INVITATION_ALREADY_USED:` (accepted or revoked),
`INVITATION_EMAIL_MISMATCH:`, `INVITATION_SEAT_LIMIT:` (entitlement),
`INVITATION_ALREADY_PENDING:` (second live invite for the same address),
`INVITATION_UNKNOWN:` (404), `PROJECT_ARCHIVED:`.

### Files

- Schema: `packages/schema/src/global/project/invitation.ts`, migration
  `20261216000100_0212_project_invitations/migration.sql`.
- Contracts: `collaborators/invitation.ts`, `invitation.schema.ts`, `invite.ts`
  (output changed), `collaborators/index.ts`.
- Service/repository: invite mint, list/revoke/preview/accept and the
  transactional `acceptInvitation`.
- BFF: `projects.invitations.{create,list,revoke,preview,accept}`; preview is
  the one `accessPublic` route (token is the credential).
- Dashboard: `project-members-panel.tsx` (one-time link + Copy + expiry +
  outstanding list with Revoke) and
  `apps/dashboard/src/app/(app)/projects/invitations/[token]/page.tsx`
  (`InvitationAcceptCard`; accept lands on `/projects/<id>`).

## Tables and slots

| Slot | Directory suffix                | Table / object             | Purpose                                                                                                                  |
| ---- | ------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 0212 | `_0212_project_invitations`     | `project_invitation`       | hashed single-use token, role, permissions, expiry, accepted/revoked stamps, partial unique pending `(project_id,email)` |
| 0213 | `_0213_project_transfer_offers` | `project_transfer_offer`   | frozen preview JSONB, from/to, status, expiry, partial unique pending per project                                        |
| 0214 | `_0214_project_archived_index`  | `projects_archived_at_idx` | expression index on `(metadata->>'archivedAt')`                                                                          |

Migration directories are `20261216000100_0212_…`, `20261216000200_0213_…`,
`20261216000300_0214_…`. There is no journal; the runner reads
`<timestamp>_<tag>/migration.sql`. The primary renumbers every E migration into
one monotonic sequence before the final migration pass.

## Integration snippets (shared files the bundle must not edit)

### 1. `packages/schema/src/ownership/table-ownership.ts`

In `TABLE_OWNERSHIP`, next to `project_collaborators`:

```ts
    project_collaborators: 'project',
    project_invitation: 'project',
    project_transfer_offer: 'project',
```

Both tables are single-writer (`project`); the BFF never reads them directly.

### 2. `packages/schema/src/global/project/index.ts`

```ts
export * from './invitation'
export * from './transfer-offer'
```

Until this lands, the ownership test cannot see the tables (they are imported
by the project repository through their direct subpaths) and schema tooling that
walks the barrel will not know them.

### 3. Runtime archived guard (deploy / scale)

`apps/api/shared/src/core/modules/project/repositories/project-access.repository.ts`
must expose the stamp:

```ts
export type ProjectAccessProject = {
    readonly id: string
    readonly ownerId: string
    /** E02: `metadata.archivedAt`; null means live. */
    readonly archivedAt: string | null
}
```

and select it (`archivedAt: row.metadata?.archivedAt ?? null`).

Then in
`apps/api/tier/runtime/src/modules/deployment/services/deployment/deployment.service.ts`,
in `assertDeploymentServiceAccess` **before** the owner/platform-operator
bypass (so an operator does not bypass the archive) and in
`assertServiceWriteAccess`’s path:

```ts
if (project.archivedAt !== null) {
    throw new RuntimeConflict({
        reason: 'PROJECT_ARCHIVED: this project is archived. Restore it before deploying or scaling.',
    })
}
```

`RuntimeConflict` already exists in `apps/api/tier/runtime/src/core/runtime.errors.ts`.
Do the same in `apps/api/tier/project/src/modules/service/services/service/service.service.ts`
(local `assertProjectAccess` wrapper) for service create/update writes, so the
service tree inherits the refusal. Both call sites are outside E02’s owned
paths.

### 4. Dashboard tree badge (optional, tree is not a project list)

`apps/dashboard/src/domains/tree/hooks/use-project-groups.ts` builds
`archived` from the default project list; because the list now excludes
archived rows, that flag is always `false`. Add one archived-only query and
merge it:

```ts
const archivedProjects = useQuery({
    ...treeEndpoints.projectsList.queryOptions({
        input: { query: { limit: 100, offset: 0, archived: true } },
    }),
    staleTime: 30_000,
})
// archivedById = new Map([...projects, ...archivedProjects].flatMap(page =>
//     (page.data?.items ?? []).map(p => [p.id, p.archived] as const)))
```

The tree still shows the group and the project page shows the archived banner;
this only fixes the badge/read-only hint in the tree.

## Validation (commands actually run)

| Command                                                                                                                                                                                                                                                                                             | Result                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bun check --no-script packages/contracts/project packages/schema/src/global/project apps/api/tier/project/src/modules/project packages/contracts/bff/modules/projects.ts apps/api/tier/bff/src/modules/projects apps/dashboard/src/domains/projects 'apps/dashboard/src/app/(app)/projects'`       | ✓ No type errors in 933 files across 6 projects                                                                                                              |
| `bun check --no-script apps/api/tier/project/src/modules/project`                                                                                                                                                                                                                                   | ✓ No type errors in 360 files (the ~270-error project-tier baseline is gone after the import fixes in owned files; no unrelated file changed by this bundle) |
| `apps/api/tier/project`: `bunx vitest run src/modules/project/services/project/project.service.spec.ts src/modules/project/services/project-access.spec.ts src/modules/project/services/collaborator-role-matrix.spec.ts src/modules/project/controllers/project.controller.spec.ts --reporter=dot` | 4 files, 230 tests passed                                                                                                                                    |
| `apps/api/tier/bff`: `bunx vitest run src/modules/projects --reporter=dot`                                                                                                                                                                                                                          | 5 files, 35 tests passed                                                                                                                                     |
| `apps/dashboard`: `bunx vitest run --config vitest.config.mts src/domains/projects --reporter=dot`                                                                                                                                                                                                  | 1 file, 5 tests passed                                                                                                                                       |
| `packages/schema`: `bunx vitest run src/__tests__/global-migrations.spec.ts src/ownership/table-ownership.spec.ts --reporter=dot`                                                                                                                                                                   | 2 files, 17 tests passed                                                                                                                                     |
| `bun scripts/check-contract-implementations.ts`                                                                                                                                                                                                                                                     | OK: 1719 procedures across 7 contract packages implemented; every `@Implement`/`procedure()` resolves                                                        |
| `bun scripts/check-access-requirements.ts`                                                                                                                                                                                                                                                          | OK: 1874 served procedures, 1827 declared, 0 ambiguous, 47 legacy in 4 controllers                                                                           |
| `bun check:abort-signal`                                                                                                                                                                                                                                                                            | OK — 181 known sites, no new un-abortable promises                                                                                                           |
| `bun check:package-subpath-imports`                                                                                                                                                                                                                                                                 | OK — 8094 imports, every subpath exported                                                                                                                    |
| `bun check:dashboard-polling`                                                                                                                                                                                                                                                                       | PASS — no new polling                                                                                                                                        |
| `bun check:a11y-audit`                                                                                                                                                                                                                                                                              | PASS — no new findings (source fallback)                                                                                                                     |
| `bun check:design-tokens`                                                                                                                                                                                                                                                                           | **FAIL, not E02**: 4 findings in `domains/environments/{clone,diff}/…` owned by E03 (`text-red-600`, `text-amber-700`); no finding in E02 paths              |
| `bun fmt --check <all touched paths>`                                                                                                                                                                                                                                                               | All matched files use Prettier code style                                                                                                                    |
| `cd packages/contracts/project && bun run build:types`                                                                                                                                                                                                                                              | ok (1 entry) — then BFF/dashboard consume the new procedures                                                                                                 |
| `cd packages/contracts/bff && bun run build:types`                                                                                                                                                                                                                                                  | ok (6 entries)                                                                                                                                               |
| `cd packages/schema && bun run build:types`                                                                                                                                                                                                                                                         | ok (166 entries)                                                                                                                                             |

Root `build:types`/turbo was never run.

## Degraded paths / known limits

- **Deploy/scale archive refusal** depends on the runtime + shared-access
  snippets above. Until then those calls are not refused; the dashboard says
  what is true (project hidden, settings/invites/transfers refused, workloads
  not stopped).
- **Multi-tenant invitation preview** resolves the project name through the
  tenant-scoped `findById`, so an anonymous preview uses the default
  organization; accepting still proves the caller's email and the invitation's
  own project/membership. A cross-tenant public link should be exercised by the
  primary before claiming multi-tenant readiness.
- **Invitee must already have an account.** The project service resolves the
  invite by email (`findUserByEmail`) at mint time, so an address with no
  platform user refuses with 404 instead of creating a dormant invitation.
  Extending this to sign-up-time invitations belongs to identity, not E02.
- **Members panel identity** shows `userId` rather than name/email; the
  project-tier collaborator contract has no user identity fields (Tier 2
  “member identity in one read” is a separate item). Invites still need the
  exact email.
- **Invitation link copy** is browser clipboard; if blocked, the field remains
  selectable and the panel says to copy manually. The raw token is shown once;
  dismissing it requires minting a new invitation.
- **Offer `note`** is accepted by the contract and ignored (the offer row has no
  note column; the frozen preview is the record). The dashboard does not send
  one.
- **Archived project tree badge** remains `false` until the optional tree
  snippet lands; the project page banner is authoritative.
- **No Postgres integration test**: repository SQL and transactions are
  type-checked and unit-tested with mocks; the primary should run the migration
    - a real accept/transfer against the dev database before promotion.

## Commit plan (primary)

1. `feat(schema): project invitations, transfer offers and archive index (0212–0214)`
   — `packages/schema/src/global/project/{invitation,transfer-offer}.ts`,
   migrations 0212–0214, schema barrel + `table-ownership.ts` snippets.
2. `feat(contracts): project lifecycle contracts` —
   `packages/contracts/project/modules/project/{collaborators/*,archive.ts,restore.ts,list.ts,index.ts}`,
   built `project-contracts` types.
3. `feat(project): archive guard, copy-link invitations, transfer offers` —
   `apps/api/tier/project/src/modules/project/**`.
4. `feat(bff): expose project lifecycle` —
   `packages/contracts/bff/modules/projects.ts`,
   `apps/api/tier/bff/src/modules/projects/**`.
5. `feat(dashboard): project lifecycle panels and invitation landing` —
   `apps/dashboard/src/domains/projects/**`,
   `apps/dashboard/src/app/(app)/projects/**`.
6. `chore(integration): runtime archived guard + tree archived badge` — the
   shared-file snippets above (owner of those paths).

## Closed after integration

The runtime deploy/scale and project-tier service-write gap is closed: `ProjectAccessProject` now carries `archivedAt`, `assertDeploymentServiceAccess` refuses `PROJECT_ARCHIVED` before the owner/operator bypass (covering every deployment mutation and replica scale through the shared write gate), and the project tier refuses non-read service-tree access with `ProjectArchived`. Reads are untouched. Specs: project-access 5/5, scale 44/44, project service 64/64.
