# 19 — Every destructive action

Baseline: `ui-wave-2`, 66 routes. Wave 3 settled one confirm primitive
(`DecisionDialog`, `DELETE.md` §3) and that device revoke must name the device
(§6). This slice re-proposes neither: it counts what exists, classifies every act
into the tiers already sketched in `components/forms/confirm-destructive.tsx:19-23`,
and states the rule that picks the tier.

## 1. Scope & method

Every mutation that destroys, revokes, cascades or is hard to reverse. Creates,
updates and toggles with a one-click inverse are excluded.

- **56 acts**, 19 route families, 40 files (34 call sites, 6 confirm components).
- **6 confirm implementations**: `ConfirmDestructive` (3 callers), `ConfirmDialog`
  (2), `DockerConfirmDialog` (2), `RemoveAccountDialog` (5), inline `AlertDialog`
  (3), inline `Dialog` (9) — wave 3 counted three.
- **6 typed gates** (project, service, own account, node, prune >5), **1 undo** (a
  10 s collaborator role-change toast, `team-view.tsx:223-238`), **9 audited**.

Method: each call site, its dialog, the handler, the FK, the audit mapper. `Idem` is
read from the handler (`404` = replay refused); `—` means not read, not "assumed".

## 2. Current state, element by element

Paths are relative to `apps/web/src/app/dashboard/`.

| # | Act | Trigger | Tier | Names | Consequence says | Undo | Idem | Audit | After |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Delete project | `projects-view.tsx:541` | typed | yes | "every environment, domain and deployment record" | no | 404 | — | toast, row gone |
| 2 | Delete service | `[projectId]/services/services-view.tsx:540` | typed | yes | "sub-services and their deployment records" | no | 404 | service-deleted | toast, row gone |
| 3 | Delete environment | `environments-view.tsx:426` | consequence | yes | "the environment and its configuration" | no | — | — | toast, row gone |
| 4 | Pause / resume environment | `environments-view.tsx:206` | none | yes | "Deploys stop; running services keep running" | click | — | — | toast |
| 5 | Disable service in environment | `environments-view.tsx:126` | none | both | "Service disabled in environment" | click | — | — | toast |
| 6 | Remove variable row | `…/configuration/environment/environment-view.tsx:746` | none | no | none — icon only | re-add | — | — | row gone |
| 7 | Remove collaborator | `[projectId]/team/team-view.tsx:289` | consequence | yes | "loses access immediately. You can add them again later." | re-invite | — | — | toast |
| 8 | Revoke pending invite | same path, pending row | consequence | yes | same sentence — never says the invite row is deleted | re-invite | — | — | toast |
| 9 | Change collaborator role | `team-view.tsx:223` | consequence | yes | "Undo puts {old} back, replacing {new}" | 10 s toast | — | — | toast + action |
| 10 | Transfer ownership | hook only `domains/project/hooks.ts:309` | — | — | — | — | — | — | no UI |
| 11 | Delete role | `settings/roles/roles-view.tsx:323` | consequence | yes | "Nobody holds this role… cannot be restored" | no | 404 | role-deleted | dialog error or row gone |
| 12 | Remove user | `settings/users/users-view.tsx:786` | typed | yes | "account is deleted permanently… cannot be undone" | no | — | user-deleted | toast, row gone |
| 13 | Ban user | `settings/users/_components/user-dialogs.tsx:32` | consequence | yes | "signed out and unable to sign in until…" | unban | — | ban | toast, row gone |
| 14 | Unban user | `users-view.tsx:604` | none | yes | — | re-ban | — | unban | refetch |
| 15 | Impersonate user | `users-view.tsx:772` | consequence | yes | reason required, read-only, 1 h | expiry | — | — | session switch |
| 16 | Delete own account | `components/account/danger-zone-card.tsx:80` | typed | phrase | "account, its sessions and its API keys" | no | — | user-deleted | sign-out |
| 17 | Revoke own session | `components/account/security-cards.tsx:470` | consequence | no | none — icon only | sign in again | — | — | toast |
| 18 | Sign out everywhere else | `security-cards.tsx:395` | consequence | n/a | none | no | — | — | toast |
| 19 | Revoke user session (admin) | `settings/users/_components/sessions-dialog.tsx:45` | consequence | no | "needs a passkey tap", once | no | 404 | session-revoked | row gone |
| 20 | Delete passkey | `security-cards.tsx:307` | consequence | aria only | none — icon only | re-enrol | — | — | toast |
| 21 | Revoke API key | `security-cards.tsx:739` | consequence | yes | "CI, scripts, the CLI — stops authenticating" | no | — | api-key-revoked | row gone |
| 22 | Turn off 2FA | `security-cards.tsx:1092` | consequence | n/a | "every backup code stops working" | re-enrol | — | — | badge off |
| 23 | Rotate platform secret | `settings/secrets/secrets-view.tsx:339` | consequence | n/a | "current one stays accepted, so nothing is cut off" | no | — | — | toast |
| 24 | Retire secret generation | same dialog | consequence | generation | "{N} stored value(s) still sealed…" | no | — | — | toast |
| 25 | Revoke join token | `nodes/_components/join-tokens-list.tsx:118` | consequence | id, 8 chars | none — title only | no | — | — | toast |
| 26 | Drain node | `nodes/_components/node-lifecycle-dialog.tsx:97` | consequence | yes | tasks moving + manager quorum | activate | — | — | toast |
| 27 | Pause node | same | consequence | yes | same two facts | activate | — | — | toast |
| 28 | Activate node | same | none | yes | same | pause | — | — | toast |
| 29 | Promote node | same | consequence | yes | quorum before→after | demote | — | — | toast |
| 30 | Demote node | same | consequence | yes | quorum before→after | promote | — | — | toast |
| 31 | Remove node | same, `_utils/node-lifecycle-guard.ts:120` | typed | yes | quorum + "keeps its place" | re-join | — | — | toast |
| 32 | Stop containers | `docker/containers/_components/containers-action-confirm.tsx:35` | consequence | 3 names +N | "in-flight requests are dropped" | start | — | — | toast |
| 33 | Restart containers | same hook, unconfirmed | none | names | — | restart | — | — | toast |
| 34 | Remove containers | confirm, `:44` | consequence | names | "anything… not stored in a volume" | no | 404 | — | toast |
| 35 | Kill / pause / unpause container | type only, `docker/_hooks/use-container-actions.ts:12` | — | — | — | — | — | — | no control |
| 36 | Prune dangling images | `docker/images/images-view.tsx:352` | typed >5 | count, not node | "Up to {bytes} can be freed" | no | — | — | toast, list refetch |
| 37 | Delete container path | `docker/…/container-file-dialogs.tsx:183` | consequence | path | "{file}… cannot be recovered" | no | — | — | dialog closes |
| 38 | Delete volume / network | absent — `domains/docker/endpoints.ts:56-59` is list-only | — | — | — | — | — | — | — |
| 39 | Delete DNS record | `admin/providers/dns/cloudflare/[providerId]/_components/records-tab.tsx:446` | consequence | record | "Anything that resolves through it stops" | recreate | — | — | row gone |
| 40 | Delete tunnel | `…/tunnels-tab.tsx:257` | consequence | tunnel | "Any connector… stops serving traffic" | recreate | — | — | row gone |
| 41 | Remove Cloudflare account | `admin/providers/dns/cloudflare/page.tsx:220` | consequence | yes | "records stay, this platform can no longer…" | re-add | — | — | row gone |
| 42 | Remove GitHub connection | `admin/providers/code/github/page.tsx:260` | consequence | yes | "next build and previews stop updating" | re-add | — | — | row gone |
| 43 | Remove GitLab connection | `admin/providers/code/gitlab/gitlab-view.tsx:326` | consequence | yes | same shape | re-add | — | — | row gone |
| 44 | Cancel deployment | `deployments/deployments-view.tsx:677` | consequence | run+svc+env | phase-specific + "Undo: redeploy" | redeploy | — | deployment-cancelled | toast |
| 45 | Roll back deployment | `deployments-view.tsx:706` | consequence | both runs | "replaces run X with run Y" | redeploy | — | partial | toast |
| 46 | Delete deployment record | hook only `domains/deployment/hooks.ts:253` | — | — | — | — | — | deployment-deleted | no UI |
| 47 | Delete webhook rule | `webhooks/webhooks-view.tsx:456` | consequence | no | none | no | — | — | toast "Rule deleted" |
| 48 | Delete notification channel | `operations/delivery/_components/channel-grid.tsx:260` | consequence | yes | "delivery history goes with it" | no | — | — | row gone |
| 49 | Delete variable template | `projects/_components/environments/VariableTemplatesCard.tsx:351` | consequence | yes | "removed for every project" | no | — | — | row gone |
| 50 | Remove service domain | `projects/_components/ServiceDomainConfig.tsx:122` | none | no | none | re-attach | — | — | toast |
| 51 | Remove project domain | `projects/_components/domains/DomainDialogs.tsx:127` | consequence | yes | EffectList of consequences | recreate | — | — | unmounted |
| 52 | Delete fleet allocation | hook only `domains/fleet/hooks.ts:128` | — | — | — | — | — | — | no UI |
| 53 | Tear down public edge | hook only `domains/reachability/hooks.ts:117` | — | — | — | — | — | — | no UI |
| 54 | Snooze inbox row | `operations/_components/inbox-item-row.tsx:138` | none | no | — | unsnooze | — | — | toast |
| 55 | Dismiss inbox row | `inbox-item-row.tsx:152` | none | no | "until the evidence changes" | none | — | — | toast |
| 56 | Mark seen | auto on mount `operations/inbox-view.tsx:98` | none | n/a | — | none | — | — | "New" clears |

Distribution: **34 consequence, 10 none, 6 typed, 6 unbuilt**. One act is undoable.

The tier does not follow blast radius: a role delete (one row, zero holders) gets a
dialog with a holder count, a passkey delete gets an icon button. Two `none` rows are
irreversible (passkey delete, join-token revoke) and four mutate someone else's
pending state. The six typed gates are the only ones that survive a mis-aimed pointer.

## 3. Target specification — the three tiers and the rule

Keep `ConfirmDestructive` as the one surface; fold the other five families into it.
Every act calls it and a rule picks the level.

**The rule, first match wins:**

1. **none** — restorable in one click *and* no other person's access or pending
   state changes: pause/resume, unban, snooze, restart, link toggles.
2. **typed name** — the record is the only copy of its identity, **or** deleting it
   destroys records the operator did not name: an address (project, service, node,
   account) or something the server cascades from. The string is the display name;
   for an account, `delete my account`, because a name is not unique.
3. **consequence** — everything else irreversible or access-revoking: the object,
   what is lost, what survives, and the way back if one exists.

Corollaries: **cascade beats depth** (#12, #16) — an act deleting rows the operator
never saw is typed whatever its count; **the reverse of a reversible is `none`**
(#14, #28); **a precondition is part of the consequence** (#11, #19); **`none` is
never irreversible** (#20, #25). Scope is always named: "this engine" and "this
fleet" differ, and a typed count is not a node name (#36).

Anatomy: title is verb + object; the body opens with the object in mono then the
consequence as `aria-describedby`; typed input exact-match; confirm repeats the verb
and the name; Cancel first and autofocused; refusals inside the dialog.

## 4. Defect ledger

- **D1 — Removing a user destroys every project they own.**
  `packages/nest/schema/src/global/project/deployment.ts:70-72` declares `ownerId …
  onDelete: 'cascade'`; `users-view.tsx:794` says only "their account is deleted
  permanently and they lose access immediately", so one click loses N projects and
  their history. `danger-zone-card.tsx:67-68` repeats it for self-delete.
- **D2 — Project delete states a number it cannot know.** `project-dialogs.tsx:169-171`
  prints `servicesCount` from `buildProjectGlance` over three `limit:100` windowed
  reads (`projects-view.tsx:93-99`): "its 3 services" while the cascade takes 40.
- **D3 — Six irreversible or access-revoking acts have no confirm.** Passkey delete
  (`security-cards.tsx:307`), own-session revoke (`:470`), sign out everywhere (`:395`),
  join-token revoke (`join-tokens-list.tsx:118`), webhook rule delete
  (`webhooks-view.tsx:451`), service-domain remove (`ServiceDomainConfig.tsx:120`) —
  three never print the object's name.
- **D4 — One-click passkey delete disables the approval path.** The card's own empty
  state (`security-cards.tsx:246-254`) says agents "cannot perform write actions"
  without a passkey, so removing the last one is a fleet change on an icon.
- **D5 — Irreversible verbs sit in kebabs with colour as the only marker.** Container
  `Remove…` (`container-row-actions.tsx:118`) shares a menu with Start/Stop; service
  delete is a kebab item (`services-view.tsx:489`); `Dismiss until it changes` sits
  under Snooze and cannot be restored (`inbox-item-row.tsx:152`).
- **D6 — Prune's scope is not the page's scope.** The page lists one engine
  (`images-view.tsx:137-149`) and calls `cluster.pruneImages`
  (`domains/docker/endpoints.ts:45`) with `all:false`: the typed gate is the count, the
  node is never named, the bytes are an upper bound on a 100-row window.
- **D7 — Preconditions arrive as failures, not reasons.** Role delete needs a fresh
  passkey (`role.service.ts:300-308`) the dialog never mentions; user remove escalates
  by closing the dialog and opening an approval dialog on a 403
  (`users-view.tsx:247-255`), so the consequence never says "this may need a colleague".
- **D8 — Undo for 1 of 56 acts, the other orphaned.** `roleChangeUndo` is wired;
  `inviteRevokeUndo` (`[projectId]/_utils/team.ts:70-100`), which the product calls
  "re-creatable from the email", has no caller outside tests.
- **D9 — Mutations without intent, success without a mutation** (`REWORK.md` §5). `markSeen` fires on
  inbox mount (`inbox-view.tsx:98-102`), clearing "New" in the read that revealed it;
  drain/pause toasts say "requested for {name}" (`node-lifecycle-dialog.tsx:135-140`);
  a partial container batch emits two toasts, one claiming N stopped while M did not.
- **D10 — The ledger is silent on 46 of 56.** `platform-audit-events.ts:19-30` maps
  deployment, service and node events only; `project.deleted` reaches the outbox
  (`project.repository.ts:359`) with no mapping, so the largest cascade leaves no row,
  and `transferOwnership` and impersonation write none on either path.
- **D11 — Destructive hooks with no control, one a dead end the UI points at.**
  `useTeardownPublicEdge` has zero call sites (`domains/reachability/hooks.ts:117`), yet
  the Cloudflare dialog sends the operator to "Network → Ingress & edge"
  (`cloudflare/page.tsx:225-231`) to do it; project-domain removal is built and
  unmounted, and transfer, deployment delete, allocation delete, kill/pause and every
  volume/network delete have no surface.

## 5. New features & actions

Four, none proposed by wave 3 (which owns one `DecisionDialog`, the deploy confirm,
device-name revoke and undo dismiss).

| # | Feature | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | **Destroy preview** | any confirm body | `destroyPreview {kind, id}` → cascaded counts and survivors | M |
| 2 | **Tier registry** | build + review | `act → tier` table; lint fails a destructive endpoint without an entry | S |
| 3 | **Precondition probe** | dialog footer | `stepUp.status` + capabilities → `blockedReason`, not a post-click 403 | S |
| 4 | **Undo slot for revocations** | toast, 30 s | server tombstone for collaborator remove and invite revoke | M |

## 6. Acceptance criteria + cross-slice notes

1. Every §2 act has a registry tier and its confirm matches it; a test enumerates
   destructive endpoints and fails on a missing entry.
2. Removing a user names the owned projects and requires the typed name; self-delete
   shows the same count.
3. Project delete states a server count or "an unknown number", never a client one.
4. No path deletes data at `none`: passkey delete, own-session revoke,
   sign-out-everywhere and join-token revoke each state what stops working.
5. A confirm needing a passkey or an approval says so before the click.
6. Every confirm names its object by its visible string, except where the id is the
   object (join token); prune names the engine and the node, never a windowed count.
7. The ledger records every irreversible act with actor and target, including
   project delete, environment delete, collaborator remove and impersonation.
8. Cancel and rollback keep their undo sentence and name the run.
9. Confirms a mis-click can complete drop from 34 to 0.

Cross-slice: 07 owns #3/#4; 11 owns #32-37 and must decide whether kill/pause return;
12 settles that volumes and networks have no write path, which §2 confirms; 15 owns
#7-13 and #16; 17 inherits the six families; 20 inherits D9; 27 inherits D10 and
should route new rows into the existing ledger, not a new tab.
