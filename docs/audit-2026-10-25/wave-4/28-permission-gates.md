# 28 — Every permission gate, per role

Scope: every gated control in the console and the mechanism behind it. Settled by wave-3:
`REWORK.md` §4.3 (Access is one area), `29-users-roles.md` (one gate, delete the name-based
hooks), `38-access.md` (person page, owner transfer, access audit). Not reopened; this slice
counts the gates that exist and says which ones lie.

## 1. Scope & method

| Enumerated | Count | Source |
|---|---|---|
| Declared capabilities | 72 in 27 resources | `packages/auth/src/authz/definition.ts` |
| Bundles | 8 | `definition.ts:315-392` |
| System roles | 9 — 5 platform (`superAdmin` 3 … `user` −1), 4 project (`owner` 3 … `member` 0) | `definition.ts:394-476` |
| Custom roles | platform scope only; contract refuses any other scope | `packages/contracts/identity/modules/role/crud.ts:19-20` |
| Capability-gate expressions in web | 53: `useCan` 29, `useProjectCan` 14, `useIsPlatformAdmin` 9, `RequirePlatformRole` 1 | `apps/web/src` |
| Full-page denials | 8 | audit, delivery, roles, secrets, users, node, admin layout, `/manage/web-app` |
| Rail entries | 22 top-level + 8 nested, in 6 groups; 4 `adminOnly` | `components/dashboard/navigation.ts` |
| Settings areas | 7, each with one `permission` or `null` | `settings/_hooks/use-settings-areas.ts:66-137` |
| Server `accessRequired(…)` declarations | 272 in 26 controllers | `apps/api/tier/**/controllers` |
| Hand-written server checks | 5 services with `roleHasPermission`, 9 `assertCanAdminister` | `tier/identity/src/modules/user` |

Gate mechanisms, web: `useCan` (platform capability), `useProjectCan` (project role OR any
platform capability), `isPlatformAdminRole` (role → rank), `RequirePlatformRole` (role list).
Server: `accessRequired(Resource.can(…))`, `roleHasPermission` in a service,
`assertCanAdminister` (rank), `assertProjectAccess(…,'read'|'deploy'|'manage'|'admin')`. There is
no `<Gate>`, no route middleware and no server-side page gate: every denial is post-hydration,
after the loader already called the API (`settings/users/page.tsx:41-58`,
`operations/audit/page.tsx:33-51`).

Server enforcement is thinner than the 272 declarations suggest: `AUTHZ_MODE` ships as `off`
(`infra/docker/compose/common/api/docker-compose.config.services.yml:69`, `access-policy.ts:66-86`)
and `evaluate()` returns `via:'off'` without deciding (`packages/nest/effect/src/access/decision.ts:66-73`).
What actually refuses is the project-access enum, the user-admin rank check, and four services
that check a capability by hand.

Role shorthand: **SA** superAdmin, **A** admin, **Op** operator, **V** viewer, **U** user (no
capabilities); project **O/M/D/m**; **C** any custom platform role.

## 2. Current state, control by control

### 2.1 Navigation and settings

| Surface | Control | Capability | Role matrix | Current behaviour | Verdict |
|---|---|---|---|---|---|
| Rail, Settings | Users & access | `isAdmin` | SA, A | hidden for V/Op/U | mechanism wrong, outcome right |
| Rail, Settings | Roles | `isAdmin` | SA, A | hidden — but V holds `role:read`, API allows `role.list` | under-grant |
| Settings hub + strip | Roles card/tab | `role:read` | SA, A, Op, V | **shown, then page denies** | defect |
| Settings hub + strip | Integrations | `null` | everyone | **shown, then "Administrators only"** | defect |
| Rail, Settings | Integrations | `adminOnly` | SA, A | hidden | disagrees with the card above |
| Settings, This node | link + page | `settings:manage` / `isAdmin` | SA, A | agree | pass (two mechanisms, one answer) |
| Settings, Secrets | link + page | `platform.secret:read` | SA | agree, page denies with the key named | pass |
| Settings, Maintenance | card | `settings:manage` | SA, A | card whose route is the hub itself | defect (wave-3 DELETE) |
| Rail, Settings | Approvals | none | everyone | U/V open it; rows annotate `Needs <capability>` | acceptable for a queue |
| Rail, Settings | Audit log | none | everyone | U/V open it, then in-page denial | defect |
| Rail | Network, DNS | none | everyone | no gate anywhere in the tree (0 of 15 files) | ungated |
| Rail | Analytics, Nodes, Services, Deployments, Docker ×5 | none | everyone | page renders for U; only row actions are gated | ungated |

The settings gate (`use-settings-areas.ts:85,95,105,115,125`) and the rail gate
(`navigation.ts:311,320,342,385`) independently answer four of the same seven questions, and
disagree on Roles (V sees the card, not the tab) and Integrations (everyone sees the card, nobody
outside SA/A sees the tab). `SettingsArea.reason` is computed at `:153-155` and read by no
component — the hub filters invisible areas out (`settings-view.tsx:39-44`), `SectionNav` too
(`SectionNav.tsx:49-50`) — so no denied area ever shows a reason.

### 2.2 Platform administration

| Surface | Control | Capability | Role matrix | Current behaviour | Verdict |
|---|---|---|---|---|---|
| Users table, page | whole page | `settings:manage` | SA, A | full-page "Not for this account" (`users-view.tsx:350-357`) | API needs the admin role set |
| Users row | Ban / Unban | `user:ban` / `user:unban` | SA, A | `hidden={!canBan}` — no reason (`:605,621`) | hidden where disabled+reason is required |
| Users row | Sessions | `session:list` | SA, A, Op | conditional render | pass |
| Users row | Password | `user:set-password` | SA, A | conditional + passkey hint | pass |
| Users row | Impersonate | `user:impersonate` | SA | `hidden`, title carries the passkey cost | pass |
| Users row | Remove | `user:delete` | SA | inside the page; API needs the admin role set + approval | acceptable |
| Users row | Role select | `user:set-role` | SA, A | row action opens a dialog; server also needs a passkey | cost undisclosed |
| Nodes list | Add node | `node:operate`, `cluster:join-token:reveal` | SA, A, **Op** | disabled + `title` via `isAdmin` (`nodes-view.tsx:262-269`) | Op under-granted, reason is `title` only |
| Node detail, capacity | Save ceiling | `node:operate` | SA, A, Op | disabled + visible reason (`node-capacity-tab.tsx:163-186`) | correct pattern, wrong capability check |
| Node lifecycle dialog | Drain/promote/remove | `node:operate`, `node:revoke` | SA, A, Op | `enabled: canManage` — the whole query is skipped (`node-lifecycle-dialog.tsx:96-105`) | controls hidden from Op |
| Roles page | whole page | `settings:manage` | SA, A | denies V/Op although both hold `role:read` (`roles-view.tsx:112-119`) | defect |
| Roles page | New role, edit, delete | `role:write` | SA, A | hidden below | pass |
| `/manage/web-app` | whole page | `isAdmin` | SA, A | "Administrators only" page | pass |

### 2.3 Project surfaces

| Surface | Control | Capability | Role matrix | Current behaviour | Verdict |
|---|---|---|---|---|---|
| Projects list | New project | `project:create` | SA, A | disabled, no reason | pass (hidden is fine: `U` has no projects) |
| Projects list | Rename | `project:write` **or owner** | SA, A **or** O | enabled for SA who is not a member; API needs `admin` on the project | super admin shown a refused control |
| Projects list | Delete | `project:delete` **or owner** | SA, A **or** O | same; server is owner-only (`project.entity.ts:205-216`) | super admin shown a refused control |
| Team page | Invite | `member:invite` | O (+ SA via platform OR) | disabled + inline note (`team-view.tsx:126-140`) | SA sees it enabled, API refuses |
| Team page | Role picker | `member:role:write` | O | disabled + title (`MembersTable.tsx:336`) | M under-granted; API `admin` includes M |
| Team page | Remove | `member:remove` | O | disabled + title (`:147,280`) | M under-granted |
| Service masthead | Deploy / Cancel / Rollback | `deployment:create|cancel|rollback` | O, M, D | hidden; viewer note explains (`services-view.tsx:273`) | pass |
| Service section nav | Configuration | `service:update` | O, M | section removed, no reason (`service-section-nav.tsx:66-68`) | nav says no, page says read-only |
| Configuration pages | fieldset + save bar | `service:update` | O, M | fields disabled, note names the key (`configuration-read-only-note.tsx:13-22`) | correct |
| Container detail | Shell tab | `container:exec` | O, M, SA, A, Op | hidden; title says "Requires maintainer" | label names a role, not the key |
| Containers row | Lifecycle `⋯` | `container:write` | SA, A, Op, O, M | disabled + `title` (`container-row-actions.tsx:80-84`) | pass, reason not announced |
| Deployments (global) | Rollback | none | everyone | no gate in the tree (0 of 8 files) | ungated; same act gated on the service page |
| Audit page | Export | `audit:read` / `audit:export` | SA, A (`export`: SA) | gated | pass |
| Inbox rows | Review approval | `capability` on the item | matches holder | row stays, text says `Needs <key>` (`inbox-item-row.tsx:86-90`) | correct |

## 3. Target specification

One rule, applied by one component, in every one of the 53 sites:

> **Visible but disabled, with a reason, when the action belongs to the user's job; hidden
> when it cannot. Never a link the nav offered and the page then denies.**

Derived per surface:

- **Gate.** `useAccess(permission, { projectId? })` → `{ allowed, pending, reason }`, wrapping
  `useCapabilities` and `useProjectCan`; `<Gate mode="hide"|"disable" reason>` renders the three
  states and nothing before `pending` resolves — never a flash then disappear.
- **Capability, not role.** Reasons name the capability, as `ConfigurationReadOnlyNote` and
  `node-capacity-tab` already do. No control may say "requires maintainer" or "requires a
  platform administrator"; both are role names standing in for a key.
- **Pages are not gates.** A page either has no gate (the queue, the list) and annotates rows,
  or it is absent from the nav and from search; the in-page "Not for this account" panels survive
  only as the direct-URL fallback. Where a page needs two capabilities (Users: page + table), the
  page gate is the weaker, so the table shows its own refusal.
- **Nav derives from the same predicate as the page**: `useSettingsAreas` supplies the settings
  strip, hub and rail Settings group; `visibleNavGroups` takes a capability set, not `isAdmin`.
- **Disabled states are announced.** The reason goes in `aria-describedby`, not `title`.

## 4. Defect ledger

1. **`useCapabilities` resolves a role name against a static map.** `permissions.ts:18-21` →
   `capabilitiesOfRole` → `capabilities[role] ?? []` (`builder.ts:390-403`). A custom role holds
   real grants at the API and `[]` in the browser, so every capability-gated control (43 of the
   53 sites) disappears for its holder. Highest-severity gate defect.
2. **Three name-based gates are still load-bearing, one is dead.** `useIsPlatformAdmin` has 9
   call sites; `useCanManageNetwork` (`platform-role.ts:58-60`) has 0; `usePlatformRole` is
   exported twice (`RequirePlatformRole.tsx:112`, `platform-role.ts:68`) and called 0 times. The
   live ones under-grant Operator (`node:operate`) and hide This node from a `settings:manage` custom role.
3. **Roles: nav says `role:read`, page demands `settings:manage`.** A viewer sees the Roles card
   and tab, then "Not for this account"; the API's own gate is `role:read`
   (`role.service.ts:171`). The only page in the tree demanding a capability its API does not.
4. **Integrations is the inverse.** `use-settings-areas.ts:125` sets `permission: null`, so the
   card is offered to every account; the rail marks it `adminOnly`; the page blocks with
   "Administrators only" (`admin/layout.tsx:43-58`).
5. **Super admin is shown project controls the API refuses.** `useProjectCan` returns true on any
   platform capability (`project-permissions.ts:42-43`) and `superAdmin` holds bundle `all`; the
   server resolves project authority from `ownerId` + collaborator rows only (`project-access.ts:50-52`,
   `project.entity.ts:205-216`). Rename, Delete, Invite and the role picker are warm for a non-member SA.
6. **Maintainer is under-granted on the team page.** Web gates on `member:role:write` and
   `member:remove` (both `project-admin`, i.e. owner only); the server grants membership
   administration at `admin` access, which includes maintainer (`project.entity.ts:71-72`).
   A maintainer cannot do through the UI what the API allows.
7. **Configuration is hidden from read-only instead of shown read-only.** The section nav drops
   the tab (`service-section-nav.tsx:66-68`) while the four configuration pages render a
   disabled fieldset plus `ConfigurationReadOnlyNote`. Two answers for one question, one of them
   unreachable by design.
8. **Two large surfaces have no gate at all.** Network/DNS: 0 gates in 15 files. Deployments: 0
   gates in 8 files, including a Rollback button identical in effect to the one gated on the
   service page. With `AUTHZ_MODE=off`, that is not only a UI lie.
9. **User administration cannot be delegated.** `user.list`, `count`, `setBanned` and the rest
   call `assertCanAdminister` (`user.rules.ts:88-93`), a hardcoded name set `{superAdmin, admin}`
   (`hierarchy.ts:39-42`) — not rank, not capability. No custom role can ever administer users
   whatever it holds, while the Users row actions are offered on `user:ban` and friends.
10. **Ban needs a passkey and says nothing.** `setBanned` calls `stepUp.assertCritical()`
    (`user.service.ts:599-607`); `BanUserDialog` mentions no verification
    (`user-dialogs.tsx:52-57`), so the first intimation is a refusal after the click.
11. **`SettingsArea.reason` is written and never read** (`use-settings-areas.ts:153-155`): the
    "disabled with a reason" model exists and is discarded at the render boundary. On the Users
    row the same denial has three idioms — `hidden` on `Button` (`users-view.tsx:605,621,669`),
    conditional render, and `disabled` + `title` — none of them announced.

## 5. New features & actions

| # | Name | User value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| 1 | Capability source of truth | A custom role works everywhere the API says it does | `lib/access` | `GET /roles` already returns `permissions`; resolve session role through the catalogue row, fall back to `capabilitiesOfRole` | S |
| 2 | Denied-action ledger | "Why is this greyed out, and who can enable it" in one place | Every `<Gate>` | none; capability + scope already known | S |
| 3 | Nav from capabilities | No rail entry that ends in a denial | `visibleNavGroups(capabilities)` | `NavItem.permission` on 22 entries | S |
| 4 | Role reachability report | Which role can reach which page, computed from the gates — the test that the matrix and the nav agree | `/access/roles` right rail | parse of the gate sites or the catalogue join | M |
| 5 | Step-up preflight | The passkey price is stated on Ban, role change and password, with the verify action attached | Users row | `StepUpService` status | S |

## 6. Acceptance criteria + cross-slice notes

1. `grep -rn "useIsPlatformAdmin\|useCanManageNetwork" apps/web/src` outside `lib/access/`
   returns 0; `usePlatformRole` is exported once.
2. A custom role holding `settings:read` + `role:read` opens Settings and Roles; holding
   `node:operate` sees Add node and drain enabled.
3. For each of the 22 rail entries the predicate used by the rail, the section nav and the page
   is one value; no entry is offered to a role the page denies.
4. `/dashboard/settings` offers no Integrations card to a non-administrator; the Roles card
   opens for a viewer.
5. A super admin who is not a project member sees Rename/Delete/Invite disabled with "You are
   not a member of this project"; the server refusal is never reached.
6. A maintainer can change and remove members through the UI.
7. Every disabled control exposes its reason through `aria-describedby`; no gated control is
   removed without a visible statement on the page that removed it.
8. Network, DNS and Deployments gate their mutations, and Rollback has one gate wherever it
   appears.

Cross-slice: 15 (Access pages) owns the route moves this slice gates; 29 (link graph) must use
the capability predicates, not hardcoded lists; 36 (keyboard) owns focus order for disabled
controls; 09 (accessibility) owns the announced-reason pattern; 38-access §2 already decided the
person page and needs defect 9 resolved before a custom role can be delegated anything.
