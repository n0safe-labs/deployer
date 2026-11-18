# C5 — approvals reason, ownership transfer, project archive

## Changed

Contract (`packages/contracts/project/modules/project/`)
- `collaborators/transfer.ts` (new): `POST /projects/{id}/transfer` `{ userId }` → project.
- `collaborators/index.ts`, `index.ts`: export + mount `transferOwnership`.
- `update.ts`: input accepts `archivedAt: string | null | undefined` (server stamps it).
- `list.ts`: query accepts `archived` (`?archived=1` / `true`); `ProjectListInput` exposes it.

API (`apps/api/tier/project/src/modules/project/`)
- `domain/project.entity.ts`: `projectRules.assertCanTransfer` (owner-only).
- `repositories/project.repository.types.ts`: `archivedAt` on `ProjectUpdateInput`.
- `repositories/project.repository.ts`: `findMany` forces `metadata->>'archivedAt' is null`
  unless `archived`; `update()` writes/clears the key; new `transferOwnership()` moves
  `ownerId` + membership rows + `project.ownerTransferred` outbox event in one transaction.
- `services/project.service.ts`: `updateProject` stamps `archivedAt`; `transferOwnership()`
  (owner-only, target must already be a member, emits `projectOwnershipTransferred`).
- `services/project-event.service.ts`: `projectOwnershipTransferred` event contract.
- `controllers/project.controller.ts`: `transferOwnership` gated by `Member.can('role:write')`.
- `authz-declarations.spec.ts`: project procedure count 44 → 45; both service specs gain a
  `transferOwnership` store fake.

Web (`apps/web/src/domains/project/`, types/hooks only)
- `endpoints.ts`: `transferOwnership`.
- `hooks.ts`: `useTransferProjectOwnership`, `useSetProjectArchived`.
- `invalidations.ts`: transfer invalidates project, list and collaborators.

## Approvals — path deviation, read this

There is no approvals module under `packages/contracts/project` or `apps/api/tier/project`.
The approval ledger lives in the identity area, so `reason` was added there:
- `packages/contracts/identity/modules/approval/index.ts`: decide body gains optional
  `reason` (1–500 chars).
- `apps/api/tier/identity/.../controllers/approval.controller.ts`: passes it.
- `apps/api/tier/identity/.../approval.service.ts`: `decide(id, decision, reason?)`, reason
  recorded on the `approval-decided` audit row.

## Coordinator must do

1. `bun run build:types` — downstream (bff/web) consume contract `dist`, not source.
2. `python3 scripts/gen-bff-delegation.py` — `project.transferOwnership` is not in
   `generated/project.delegation.ts`, so the route 404s publicly until regenerated.
3. Decide on two gaps this batch could not close inside the owned paths:
   - `archivedAt` is stored in `projects.metadata` (jsonb) because a real column needs a
     migration in `packages/nest/schema`; `projectSchema` (contracts-entities) has no
     `archivedAt`, so it is accepted on update but not RETURNED by list/findById.
   - `archived` is a query flag beside `filter`, not a filter field (archive is not a column).
4. Optional: `/projects` URL state (`?archived=1`) belongs to the list UI (no pages here).
