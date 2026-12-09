# P02 — Access

**Baseline:** `rewrite-v3`, audit start `HEAD = 6f3cab88b`; evidence re-checked at `eabe7d719`. `git diff --name-only 6f3cab88b..HEAD` returns **0 files** for the Access dashboard routes, `domains/access*`, `packages/contracts/bff/modules/access.ts`, the BFF Access module, and the identity user/role/invitation/api-key/audit/step-up/approval modules, so every line number below is valid against both.
**Scope:** the eight routes under `apps/dashboard/src/app/(app)/access` (`/access`, `/users`, `/users/[userId]`, `/roles`, `/invitations`, `/keys`, `/review`, `/audit`) plus their `_components`, `domains/access`, `domains/access-extras`, and the contracts/BFF/identity chain behind them.
**Method:** page → domain hook → `packages/contracts/bff` → BFF controller/service → identity service → schema/DB, read at HEAD. A control is treated as real only when a server handler exists and enforces its own permission. Mocks, in-memory stores, fake success, dropped response fields and dead controls are findings.
**In-flight work:** the working tree was dirty throughout (up to 75 modified / 96 untracked files from concurrent workstreams), but **none** of the audited Access paths changed. The untracked Organizations feature (`organization.ts`, `0119/0120` migrations, BFF/identity/contracts modules) is **not in HEAD and is not audited**; it may change the tenancy answers in §4. No product code was edited by this audit.

## 1. Per-page verdicts

| Route | Verdict | Priority | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| `/access` | **ENHANCE** | P3 | `apps/dashboard/src/app/(app)/access/page.tsx:56-59` (panel titled “Review”), `:134-138` (project-membership claim), `:140-156` (capability count only); `apps/dashboard/src/domains/access/hooks.ts:28-35` (30 s poll); `layout.tsx:55` (separate “Access review” tab) | Rename the counts panel “At a glance” (it collides with the “Access review” tab), show the capability names not just their count, add a stale/as-of marker for a failed background refetch, and soften or link the “no read that lists a person’s projects” claim (`access.roles.assignments` does support `subjectId`). |
| `/access/users` | **ENHANCE** | P2 | `apps/dashboard/src/app/(app)/access/users/page.tsx:69-76` (gate on `user:list` only), `:91-99` (wrong NotChecked explanation), `:226-233` (generic ReadError); `apps/api/tier/identity/src/modules/user/services/user.service.ts:226-248` (also requires admin); `layout.tsx:41-44` | Add a server-provided `administrator` fact (or make list/count honour `user:list`), render a real “you may not administer accounts” denied state, add Last active/MFA columns already present in the row, and hide actions the server’s rank check will refuse. |
| `/access/users/[userId]` | **ENHANCE** | P2 | `apps/dashboard/src/app/(app)/access/users/[userId]/page.tsx:90-112` (“No account has this address”), `:156-163` (self step-up), `:187-191` (“Email” row), `:283-295` (self session revoke disabled); `domains/access/hooks.ts:66-73` (`keepPreviousData`) | Drop `keepPreviousData` on the id-keyed detail (or render only when `user.id === userId`), fix the not-found wording and return 404 semantics, label the verification row, link the role, show MFA/last-active, render audit verbs instead of raw actions, and allow self session revocation with the step-up path. |
| `/access/roles` | **ENHANCE** (blocked by P0) | **P0** | `packages/contracts/identity/modules/role/crud.ts:16-29,51-63`; `packages/contracts/bff/modules/access.ts:573-585,596-607`; `apps/dashboard/src/app/(app)/access/roles/role-editor.tsx:211-225`; `apps/api/tier/identity/src/modules/role/role.service.ts:585-655` | **Fix the update schema first** (explicit optional fields with no defaults, in both contracts; add a `{label}` parse test). Then split assignments out of the catalogue page, filter offered roles by the server’s `grantable`, replace the 100-row person select with a searchable picker, use `role.grantable` in the editor, and add rank/scope checks to role delete and unassign. |
| `/access/invitations` | **ENHANCE** | P2 | `apps/dashboard/src/app/(app)/access/invitations/page.tsx:122-129` (no step-up notice); `apps/dashboard/src/app/(app)/access/_components/invite-sheet.tsx:36-40,133-156`; `apps/api/tier/identity/src/modules/role/invitations/invitation.service.ts:200-212`; `:214-219` (no duplicate check); `packages/contracts/bff/modules/access.ts:451-455` (delivery facts dropped) | Gate or notice step-up for any role except `user`; show inviter/expiry/used/revoked and an “expires soon” badge; prevent duplicate pending invites per email; surface `emailDelivered`; add server pagination/filtering and bulk revoke. |
| `/access/keys` | **ENHANCE** | P1 | `apps/api/tier/identity/src/modules/api-key/api-key.controller.ts:28-83` (no step-up), `api-key.service.ts:312-381,429-538`; `apps/dashboard/src/app/(app)/access/_components/create-key-sheet.tsx:64,201,309-313`; `keys/page.tsx:168-189,318-333,374-403`; `_components/secret-dialog.tsx:32-46` | Require step-up for minting/rotating/revoking any key whose role is above `user` (parity with privileged invitations); default to the narrowest scope and explain that scope **narrows** the key; block repeat rotation and hide Rotate for expired keys; change the expiring banner CTA from Revoke to Rotate; show scope names, last used, revoked-at and successor; prevent dismissing the one-time secret; either move “your keys” to account settings or add an admin-wide key inventory. |
| `/access/review` | **REBUILD** — otherwise **REMOVE** | P1 | `apps/dashboard/src/domains/access-extras/hooks.ts:81-124` (“MOCK decisions over real people”; module-level store); `review/page.tsx:44-53` (first 100), `:105` (frozen `now`), `:117` (`twoFactorEnabled` only), `:172-179` (completion alert), `:207-211` (impossible “narrow by role” instruction), `:404-414` (fake completion); `lib/store.ts:5-18` | If funded: add a real campaign/decision/apply backend (scope snapshot, reviewer + justification, second approver for removals, audit events), server pagination/role filter, and passkey+TOTP facts; show never-active/unknown MFA as reasons. If not funded this cycle: remove the tab and route now, keep the audit actor/filter helpers from `access-extras`, and stop presenting a non-persistent preview as a certification. Minimum interim: page-level Preview badge and “mark for removal” wording. |
| `/access/audit` | **ENHANCE** | P1 | `apps/api/tier/identity/src/modules/audit/audit.service.ts:167-186` (drains all pages, `truncated:false`), `:96` (raw detail in CSV), `audit.repository.ts:159-179`; `apps/api/tier/bff/src/modules/access/access.mapper.ts:597-605` (list redacts, export does not); `audit/page.tsx:156-160` (client filters), `:720-801` (drawer omits `detail`), `:82-98` (localStorage filters) | Cap and redact the export server-side and set `truncated`; render `detail` (from→to, sessionId, keyId, path, projectId) and add resource typing/links; move kind/resource/outcome/date filters to the server; distinguish denied from read-error; scope saved filters per user; cross-link and differentiate `/audit` (hash-chained platform audit) from this auth-event log. |

**Summary:** 7 ENHANCE, 1 REBUILD-or-REMOVE, 1 P0 (roles contract), 3 P1 page areas (keys, review, audit), 4 P2, 1 P3.

## 2. What is actually live

| Capability | Live? | Where it ends |
|---|---|---|
| Overview counts, viewer capabilities, step-up state, not-checked sources | **Yes** | `useAccessOverview` → `access.overview` → `AccessController.overview` → `AccessDirectoryService.overview` → identity `user.count`, `invitation.list`, `role.list`, `role.effective`, `stepUp.status`. Counts degrade individually to `null`; operator/viewer get `null` for admin-only counts. |
| People list/detail + role, suspension, password, session revoke, delete | **Yes** | `access.users.list/get/setRole/setSuspension/setPassword/revokeSession/delete` → BFF AccessController/AccessDirectoryService → identity `UserService` with capability + admin/rank + step-up checks. Delete is the exception: it skips credential revocation (§5). |
| Role catalogue, matrix, create/update/delete, assign/unassign, effective preview, scope options | **Yes, but update corrupts** | `access.roles.*` → `AccessRolesService` → identity `RoleService`. All 29 Access procedures have handlers and a dashboard caller. Role **update** is broken by contract defaults (§5 P0). `scopeOptions` is BFF-local (project/fleet reads), no identity call. |
| Invitations create/list/revoke and public preview/accept | **Yes** | Token hashed at rest, returned once, 72 h TTL, single-use claim in one transaction, inviter re-check at accept, step-up for role ≠ `user`. The public page is `/invite/[token]`. Delivery result is dropped by the BFF. |
| API keys list/create/rename/rotate/revoke (self only) | **Yes** | `access.keys.*` → `AccessCredentialsService` → identity `ApiKeyService` → `apikey`, scoped to `referenceId`. Secret returned once and never listed; Better Auth hashes at rest. No admin-wide inventory and no step-up. |
| Access review decisions / completion | **No (client-only)** | `useReview` is a module-level in-memory store; “Complete review” writes a timestamp locally. No contract, table, audit event, reviewer identity or apply step. Real reads used: people list and MFA policy. |
| Audit list + CSV/JSON export | **List yes; export unsafe** | Cursor list is real over `auth_audit_events`. Export drains every page, returns raw `detail`, always `truncated:false`, and has no server-side filters beyond action/actor/target. The detail drawer never renders `detail`. |
| Step-up (passkey) for critical actions | **Yes on the identity leg, coverage gaps** | `StepUpService.assertCritical` on role CRUD/assign/unassign, user role/ban/password/session/delete, privileged invite. **Not** on API-key mint/rotate/revoke or SSO/SCIM writes. UI gates exist on person/role pages but not keys/invitations. |
| Audit of sensitive actions | **Partial, best-effort** | oRPC denials and most identity mutations are recorded; failed sign-ins are not (auth hook is `after`/2xx only), self-service password/2FA/passkey changes are not in the route map, and `AuditService.record` swallows write failures. |

No Access contract is a stub and no Access procedure is dead: all 29 have a dashboard caller (`apps/dashboard/src/domains/access/hooks.ts` lines 30–439). No backend `mock`/`fixture`/`localStorage` exists in the access chain; the only `localStorage` in scope is the audit page’s saved filters.

## 3. Remove / merge / move

1. **Remove or rebuild `/access/review`.** It is the only genuinely fake screen in the section: decisions do not persist, “Complete review” is a local success, and the first-100 cap cannot be widened from the page. Removing it also means removing `useReview` and the review-only exports in `domains/access-extras/model.ts`; keep `buildDirectory`/`resolveActor`/`resolveTarget`/`filterAudit`, which the audit page uses. If removal is chosen, delete the tab from `layout.tsx:55`, the route directory and its loading/error files.
2. **Move “API keys” or make it honest.** The page is self-service only (`keys/page.tsx:117-155,288-293`), while the section header claims “which … API keys exist”. Either move it to `/settings/account` or add an admin-wide key inventory contract; until then rename the tab/page “Your API keys”.
3. **Merge role assignments into People.** `/access/roles` mixes catalogue, cross-role matrix and live assignments; assignments are a per-person concern and `access.roles.list` already returns them while the page fetches `access.roles.assignments` again (`access.ts:282-289`; `roles/page.tsx:44,49`). Move assignment management to the person page/People bulk actions (or a dedicated Assignments tab) and drop the duplicate payload.
4. **Rename the overview panel.** “Review” on `/access` reads as the Access review workflow; “At a glance” removes the ambiguity.
5. **Do not merge `/access/audit` into `/audit`.** They are different stores with different guarantees: `/access/audit` reads `auth_audit_events` (not tamper-evident), `/audit` reads the hash-chained `platform_audit_events`. Rename this tab “Authentication audit” and cross-link both, or unify only after the data model is unified.
6. **Keep `/access/users/[userId]` as a page.** Platform access, sessions and per-person history are contextual enough to justify the route; only the stale `keepPreviousData` render needs fixing.

## 4. Security and permissions

### 4.1 Role/capability baseline

Built-in roles and bundles: `packages/auth/src/authz/definition.ts:368-403,463-543`. Capability gate: `apps/api/shared/src/core/authz/role-catalog.ts:134-144`.

| Capability/action | superAdmin (3) | admin (2) | operator (1) | viewer (0) | user (−1) |
|---|---|---|---|---|---|
| `audit:read` | yes | yes | yes | **yes** | no |
| `audit:export` | yes | yes | no | no | no |
| `user:list` / `user:get` | yes | yes | yes | yes | no |
| `user:create` / `user:update` | yes | yes | no | no | no |
| `user:set-role`, `role:write/assign` | yes | yes | no | no | no |
| `user:ban`, `user:set-password`, `session:delete` | yes | yes | no | no | no |
| `user:delete`, `user:impersonate` | yes | no | no | no | no |
| API-key mint/rotate/revoke | self-service, role strictly below the caller | same | same | same (usually no lower role) | same |
| Project roles | — | — | — | — | no platform audit/user/role capabilities |

### 4.2 Where enforcement lives

| Control | Dashboard | BFF | Identity / DB | Result |
|---|---|---|---|---|
| Overview / people reads | capability-based hide (`users/page.tsx:69-76`) | `accessDelegated`, no local check | `user:list` gate **plus** `assertCanAdminister` (`user.service.ts:226-248`) | **Mismatch:** operator/viewer pass the UI gate then get a generic read error |
| Person mutations | step-up/rank-aware controls (`person-actions.tsx:62-109`) | delegated | capability + admin + rank + `assertCritical` (`user.service.ts`, `grants.service.ts`) | Enforced; UI offers some actions the server refuses |
| Role CRUD/assign | step-up-aware (`roles/page.tsx:47`, editors) | delegated | writer + rank + permission subset + step-up (`role.service.ts:398-436,493-494,1069-1085`) | Enforced for create/update/assign; **delete/unassign lack rank** |
| Invitations | capability only; **no step-up UI** (`invitations/page.tsx:122-129`) | delegated | `user:create`; rank/subset; step-up for role ≠ `user` (`invitation.service.ts:160-212`) | Server smart, UI fails after submit |
| API keys | self-service; **no step-up UI** | delegated | `accessSelf`; ceiling strictly below actor; **no `assertCritical`** (`api-key.controller.ts:16-83`, `api-key.service.ts:180-213`) | **Gap:** session-only mint of a long-lived admin key |
| Audit list/export | hides export without capability | delegated | `audit:read` / `audit:export` (`audit.controller.ts:22-41`) | Enforced; installation-global |
| Audit data contract | — | — | no tenant/result columns; no `resourceType` (`audit.ts:21-47`) | Cannot scope by org/project; outcome lives in `detail` |
| Step-up | UI gates on person/role pages | none | `assertCritical`, passkey only, 300 s (`step-up.service.ts:172-196`) | Enforced where called; see §4.3 |

**AUTHZ_MODE note.** The pure gate defaults to `off` (`apps/api/shared/src/core/authz/access-policy.ts:218-231`) and dev compose uses `shadow` (`infra/docker/compose/docker-compose.services.dev.yml:320`), but the shipped common compose defaults to `enforce` and refuses `off` under `NODE_ENV=production` (`infra/docker/compose/common/api/docker-compose.config.services.yml:85`). A key-scope/permission bypass exists only where the gate is off or shadow; it is a fail-open default, not the shipped configuration.

### 4.3 Step-up coverage

| Action | Server `assertCritical` | UI gate/notice | Evidence |
|---|---|---|---|
| Role create/update/delete/assign/unassign | yes | yes | `role.service.ts:493-494,592-593,719-720,789-790,930-931,1069-1085` |
| User set-role / suspend / password / session revoke / delete | yes | yes on person pages | `grants.service.ts:97-112`; `user.service.ts:591-600,691-699,729-737,774-782,811-819` |
| Privileged invitation (role ≠ `user`) | yes | **no** | `invitation.service.ts:200-212`; `invitations/page.tsx:122-129` |
| API key create/rotate/revoke | **no** | **no** | `api-key.controller.ts:28-83`; no `StepUpService` import in `api-key.service.ts` |
| SSO/SCIM/settings writes (adjacent) | **no** | n/a | `sso.service.ts:283-339` |
| Self-service password / 2FA disable / passkey delete | no server proof found | client notice only | `domains/settings/hooks.ts:143,213,383` |

TOTP is deliberately not accepted as a critical proof; there is no “enrol a passkey” link when a TOTP-only admin hits `assertCritical`, so those accounts cannot perform critical actions. `StepUpNotice` calls `window.location.reload()` (`_components/step-up.tsx:28-34`), which discards an open form and any just-generated password when the ceremony is started from inside a sheet (`person-actions.tsx:166,349,428`).

### 4.4 Security findings worth naming

- **P0 data integrity, not escalation:** the role-update contract injects defaults (see §5 #1), which can silently demote a global role or un-scope an unassigned scoped role.
- **P1 credential lifecycle:** admin `user.delete` never calls `revokeCredentials` (self-delete does), and `apikey.reference_id` + `authz_grants.subject_id` have no FK/trigger. Rows survive account deletion; whether an orphaned key can still authenticate was not runtime-verified.
- **P2 widening:** `role.unassign` checks existence only, not the caller’s scope/grantability (`role.service.ts:926-954`), so a `role:assign` holder can remove a deny grant or a grant outside their scope. `role.delete` also has no rank check (`:715-743`).
- **P2 split-brain:** the route gate and overview capabilities include `authz_grants`, but identity service checks use only the stored `user.role` (`access-policy.ts:125-146` vs `role.service.ts:1050-1066`; `invitation.service.ts:161`; `api-key.service.ts:204`). Custom-role-only holders see controls and are refused.
- **P2 tenancy:** HEAD has no organization model and `auth_audit_events` has no tenant column, so every platform `audit:read` holder sees all projects’ events; project roles cannot read audit at all. The untracked Organizations work may change this.
- **P2 approval/gate contradiction:** `user.delete` accepts an approval to substitute for `user:delete` in the service, but the controller gate requires `user:delete`; under `enforce` the caller is refused before the approval path runs (`user.controller.ts:215` vs `user.service.ts:833-848`).

## 5. Top 10 issues

1. **P0 — Every role edit silently writes schema defaults.** `roleBodySchema.omit({name}).partial()` is used in both the BFF (`access.ts:596-607`) and identity (`role/crud.ts:51-63`) contracts, but Zod 4.6.7 `.optional()` over a defaulted field **applies the default**. Verified at runtime: parsing `{label:'x'}` yields `{label:'x', rank:0, scope:'global', resourceId:null, description:null}`. The editor sends only changed fields (`role-editor.tsx:211-225`). Effect: editing a label on a global role demotes rank to 0 and clears the description; on a scoped role it either fails with “reassigned before changing scope” (if held) or silently un-scopes it (`role.service.ts:585-655`). Fix with an explicit optional patch schema without defaults and a parse test.
2. **P1 — Access review is a mock presented as a real attestation.** Decisions live in a module-level in-memory store (`access-extras/hooks.ts:81-124`), “Complete review” writes only a local timestamp (`review/page.tsx:404-414`), there is no backend/audit/apply/reviewer, the page covers at most the first 100 accounts and tells the user to narrow by a role filter that does not exist (`:44-53,207-211`), and `twoFactorEnabled` misses passkeys (`:117`). No page-level Preview badge. Rebuild with a real backend or remove the tab.
3. **P1 — API-key mint/rotate/revoke bypass step-up.** `ApiKeyController` uses only `accessSelf`, and `api-key.service.ts` never imports `StepUpService`. A superAdmin can mint a 365-day **admin** key from a session without the passkey proof required for role changes, bans, password changes and privileged invitations. Require `assertCritical` for any key above `user`, and mirror the gate in the create sheet.
4. **P1 — Audit export is unbounded and unredacted.** `AuditService.export` drains every page, hardcodes `truncated:false`, and serialises raw `detail` into CSV; the list path redacts `detail` (`access.mapper.ts:597-605`). The contract promises a cap (`access.ts:433-438`). CSV formula injection is also unmitigated. Cap, redact and escape server-side; honour `truncated`.
5. **P1 — Account deletion leaves credentials and grants behind, and the dialog says otherwise.** `UserService.delete` (`user.service.ts:804-860`) calls only `users.delete`; `deleteSelf` explicitly calls `revokeCredentials` (`:277-279`). `apikey` and `authz_grants` have no FK. The confirmation copy says keys are deleted (`person-actions.tsx:295`). Add revocation to the admin path; verify whether orphan keys can still authenticate.
6. **P1 — Project-ownership FK is drifting between source and migration.** Drizzle says `projects.owner_id … onDelete: 'cascade'` (`packages/nest/schema/src/global/project/deployment.ts:79-81`), migration 0052 says `RESTRICT` (`20261118100500_0052_project_owner_fk_restrict/migration.sql:1-15`). A `db:push`/schema-built database would cascade-delete projects on user deletion; the next `db:generate` reintroduces cascade. Fix the schema source; then replace the generic delete failure with a typed “owns projects” error the dialog can name.
7. **P2 — The People page is offered to roles the service refuses.** Operator/viewer hold `user:list` (`definition.ts:370-374`), so `users/page.tsx:69-76` and the tab show the page, but `user.list/count` also require admin (`user.service.ts:226-248`). They get “couldn’t read the people list … check the API” instead of a denial. Add a server-computed administrator fact and a denied state.
8. **P2 — Action offers ignore rank and the server’s `grantable`.** Person actions are capability-only (`person-actions.tsx:62-109`), so an admin sees Change role/Suspend/Set password on peers and superAdmins and gets `FORBIDDEN`; a superAdmin sees Impersonate on another superAdmin. `isGrantable` refuses root→root although the server permits it, and never requires platform scope (`access.mapper.ts:103-118`), so project-scoped and custom roles appear in pickers and are refused. The assignment editor filters `!isSystem` only and caps people at 100 (`assignment-editor.tsx:26-34,55`). Use the response’s ranks and `grantable` facts.
9. **P2 — Audit is incomplete as evidence.** The detail drawer never renders `detail` (`audit/page.tsx:720-801`), so from→to/session/key/path facts are invisible; kind/resource/outcome/date filters run only over loaded rows (`:156-160`); failed sign-ins produce no row (`packages/auth/src/server/auth.ts:574-577`), self-service password/2FA/passkey changes are absent from the auth route map (`packages/auth/src/audit/request.ts:51-67`), and audit writes are best-effort (`audit.service.ts:141-149`).
10. **P2 — Step-up UX creates dead ends and loses work.** Reloading the page on passkey success wipes an open form (`step-up.tsx:28-34`); the Invitations page has no notice/gate, so a privileged invite fails only after submit; a TOTP-only admin has no enrolment link and cannot satisfy `assertCritical`; the Keys page has no step-up concept at all.

**Additional P2s not in the top 10:** API-key rotation is repeatable and leaves multiple live successors (`api-key.service.ts:429-533`); custom-role-only actors are refused by name-based service checks; `scopeOptions` caps at 50 projects and N+1s environments; group scope falls through to the node-manager check (`role.service.ts:341-383`); duplicate pending invitations and duplicate key names are unconstrained; the one-time secret dialog can be dismissed by Escape/outside click (`secret-dialog.tsx:32-46`); key expiry banner defaults to Revoke instead of Rotate (`keys/page.tsx:168-189`); organization grants are stored but inert in HEAD (`role-catalog.ts:172-203`).

## 6. Backend / contract gaps

| Area | Gap | Evidence |
|---|---|---|
| Role update | Patch schema uses defaults through `.partial()`; add explicit optional fields and a parse test | `packages/contracts/identity/modules/role/crud.ts:51-63`; `packages/contracts/bff/modules/access.ts:596-607` |
| Role lifecycle | Delete has no rank check; unassign has no scope/grantability check; pending invitations are ignored when deleting a role | `role.service.ts:715-743,926-954,733-743` |
| Role scopes | `group` scope has no editor representation and falls through to `node:operate`; `scopeOptions` omits groups/services and caps projects at 50 | `role-model.ts:16-21`; `role.service.ts:341-383`; `access-roles.service.ts:64-85` |
| Effective permissions | Service checks use stored `user.role`, not `authz_grants`; custom-role holders are refused despite UI capabilities | `role.service.ts:1050-1066`; `access-policy.ts:125-146` |
| User delete | No credential revocation, no typed “owns projects” failure, approval path conflicts with the controller gate | `user.service.ts:804-860`; `user.controller.ts:215` |
| Sessions | No bulk revoke in the Access BFF despite identity implementing `user.revokeSessions`; no session last-activity field | `packages/contracts/bff/modules/access.ts:863-871`; identity `user/admin.ts:41-53` |
| Suspension | No reason/duration in contract or audit; `banExpires` unused | `access.ts:522-528`; identity `admin.ts:27-39` |
| People rows | No `roleRank`/`administrator` fact; `AccessSession` lacks last activity; detail maps security fields to `null` | `access.ts:95-159`; `access-directory.service.ts:282` |
| Invitations | `emailDelivered`/`emailReason` dropped; no `invitedBy`; duplicate pending invites allowed; accept skips inviter re-check when `createdBy` is null and writes `user.role` without re-validating role existence/permissions | `access.ts:451-455`; `invitation.service.ts:214-219,363-375`; `invitation.repository.ts:384-401` |
| API keys | No step-up; create annotates scope after Better Auth mint (non-atomic); rotate repeatable and non-transactional; custom global roles offered but `findPlatformRole` reads only legacy `roles`; scope ids unvalidated; no admin inventory | `api-key.service.ts:235-285,429-533`; `api-key.repository.ts:265-291` |
| Audit | Export unbounded/unredacted/always `truncated:false`; no `resourceType`/org/result columns; filters are action/actor/target only; auth failures and self-service credential changes unaudited; writes best-effort; Access log is not tamper-evident | `audit.service.ts:141-186`; `audit.repository.ts:109-179`; `packages/nest/schema/src/global/identity/audit.ts:21-47`; `packages/auth/src/server/auth.ts:574-577` |
| Access review | No review namespace, table, decision or apply contract | `packages/contracts/bff/modules/access.ts:861-900` |
| Pagination | Invitations, keys, roles and assignments are unbounded; user list offset unbounded; `q` unbounded and used in `ilike` | `access.ts:484-492,565-571,693-699,747-753` |
| Org/tenancy | Contracts accept `organization` grants; HEAD has no organization table and the resolver ignores them | `access.ts:233`; `role-catalog.ts:172-203`; `packages/nest/schema/src/global/identity/authz.ts:95-97` |
| Error typing | BFF contracts expose only the seven standard codes; clients cannot distinguish email-taken/role-held/owns-projects except by message | `packages/transport/orpc/src/standard-errors.ts:33-51,223-263` |

## 7. What should work differently, by page

- **Overview:** “At a glance” counts, capability names, as-of timestamp, no “Review” collision; fix the project-membership claim or link to assignments.
- **People:** server-driven admin/denied state; Last active + MFA columns from the existing row; hide peer/higher-rank actions using `role.rank`; add bulk suspend and “revoke all sessions”; typed delete refusal naming owned projects.
- **Person detail:** no previous person flash; 404 semantics; “Email verification” label; role link + rank; MFA/last-active; humanised history with actor/target links; self session revocation with step-up.
- **Roles:** fix the patch contract; assignment management moved to People or its own tab; `grantable`-filtered pickers; searchable person picker; show descriptions/risk/holder counts; rank checks on delete/unassign; exclude or link group roles.
- **Invitations:** step-up notice/gate; inviter, used/revoked timestamps, relative expiry, expiring-soon badge; duplicate-pending prevention with “revoke existing / resend”; server pagination/filter; bulk revoke; surface delivery failure and copy-link.
- **Keys:** step-up for privileged keys; secure default (project/environment or explicit choice); explain scope narrowing; resolve scope names; block repeat rotation; hide Rotate on expired/rotated keys; show revoked-at/successor/last-used; banner CTA Rotate; protect the one-time secret; move to account or add admin inventory; gate Create for `user` rank with an explanation.
- **Review:** either real campaigns/decisions/apply/audit/export, server-side role/pagination, real MFA facts; or remove the tab. Interim: page-level Preview badge and “mark for removal” wording.
- **Audit:** render `detail` and resource links; server filters for kind/resource/outcome/date; capped/redacted/escaped export; next-page error handling; denied vs error; per-user saved filters; cross-link `/audit`; distinguish auth events from the hash-chained platform log.

## 8. State coverage

| Route | Loading | Error | Empty | Denied | Pagination/search/filter | Destructive confirm |
|---|---|---|---|---|---|---|
| `/access` | skeleton | read error; per-count “not counted” | n/a | counts `null` | n/a | n/a |
| `/users` | yes | generic read error; stale silent | filtered/unfiltered | **wrong: read error, not denied** | URL search/role/status/sort/page | suspend/delete/password |
| `/users/[userId]` | yes | read error; stale silent | unknown user inline, HTTP 200 | read error | n/a | session revoke/delete |
| `/roles` | yes | read error/NotChecked | empty catalogue | empty state | matrix search only; no pagination | type-to-confirm delete, unassign confirm |
| `/invitations` | yes | read error; stale silent | filtered/unfiltered | read error, not denied | client search/status/sort; no pagination | revoke |
| `/keys` | yes | read error/NotChecked | empty | no separate denied (self-only) | none | revoke/rotate, repeat rotate allowed |
| `/review` | yes | people error; MFA policy error ignored | yes | yes | search + needs/all; first 100 only | “Complete review” confirmation (local only) |
| `/audit` | yes | read error; next-page silent | filtered/unfiltered | denied when caps known; 403 may look like read error | server action/actor/target + cursor; other filters local | export (no confirm) |

## 9. Unverified

- Whether an API key whose `referenceId` no longer has a user can still authenticate; the rows are definitely not revoked, but Better Auth’s resolver was not exercised.
- Whether the deployed database is built from migrations (RESTRICT) or `db:push` (schema cascade); this decides the practical severity of the project-owner FK drift.
- The live `AUTHZ_MODE` value in each deployment; static evidence: code default `off`, dev compose `shadow`, shipped compose `enforce` with `off` refused in production.
- Whether Better Auth updates `apikey.last_request` on every key use; the UI labels it “last used”.
- Whether `user.two_factor_enabled` is ever set by the passkey flow (the review page assumes it is TOTP-only).
- Whether the public invitation preview/accept routes forward a logged-in inviter’s session, which determines the self-accept guard’s effectiveness through the BFF.
- Whether `fleet.listServers` used by `scopeOptions` is membership-scoped and paginated.
- Whether the group-scope path is reachable end-to-end; the code falls through to `node:operate`, which looks like a bug but was not executed.
- Runtime behavior of enforce-mode `user.findById` without `.orSelf()` (BFF shell calls it for the signed-in account).
- The untracked Organizations work (schema, BFF, identity, migrations) is not audited and may supersede the tenancy findings.
- No build, test, migration or browser run was performed; this is a static audit plus one isolated Zod semantics check.

## 10. In-progress working-tree edits (not audited)

At audit end the tree had ~75 modified and ~96 untracked files. The audited Access/BFF-access/identity-access files were unchanged. Relevant concurrent work:

- `packages/nest/schema/src/global/identity/{auth,index}.ts` — modified (tenant/organization columns).
- `apps/api/tier/identity/src/modules/role/role.module.ts`, `app.module.ts` — modified (organization registration).
- `packages/contracts/identity/index.ts` — modified.
- Untracked: `apps/api/tier/identity/src/modules/organization/**`, `apps/api/tier/bff/src/modules/organizations/**`, `packages/contracts/{bff,identity}/modules/organization*/**`, `packages/nest/schema/src/global/identity/organization.ts`, `migrations/global/20261209*_organization*`, `docs/feature-wave/`.
- Other modified/untracked areas (egress, traefik/ingress, setup, runtime triggers, project manifest/schema) do not touch this report’s evidence.

`docs/page-audit-2026-12-09/` already contains P03/P04/P05/P08/P11/P12/P13 and the shared README from other managers; only `P02-access.md` was written here.
