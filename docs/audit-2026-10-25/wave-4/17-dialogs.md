# 17 — Every dialog and sheet

Settled input: `wave-3/REWORK.md` §1.2 item 7 (`DecisionDialog` / `FormSheet`), `wave-3/04-components.md`
§2 row 7 and §5 P3. This slice does not reopen "modal = decision, sheet = form"; it counts what exists,
maps every instance to that contract, and records what the area view could not see.

## 1. Scope & method

| Family | Files | Instances | Note |
|---|---|---|---|
| `shadcn/dialog` | 49 importers | **57** `<Dialog>` roots | 1 importer (`container-modal-header.tsx`) imports only Title/Description |
| `shadcn/alert-dialog` | 2 | **3** | `channel-grid.tsx:261`, `security-cards.tsx:739`, `:1092` |
| `CommandDialog` | 1 | 1 | `components/dashboard/command-palette.tsx:206` |
| Hand-rolled overlay | 1 | 1 | `app/auth/signin/page.tsx:84` (`fixed inset-0 z-50`) |
| `shadcn/sheet` · `drawer` | **0** · 0 | **0** · 0 | Sheet primitive exists (`vendor/…/sheet.tsx:24`), used only by `sidebar.tsx:12`; no drawer, no `vaul` |
| `shadcn/popover` | 5 | 5 roots | 0 used as a modal; exempted in §2 |

**62 modal surfaces** (57 + 3 + 1 + 1). Method: `grep -rl shadcn/dialog`, one row per root, size from
each `DialogContent` class, dismissal from the primitive (`dialog.tsx:50`; 0
`onInteractOutside`/`onEscapeKeyDown` tree-wide), focus from `autoFocus` (3) plus Radix first-tabbable,
states from `isLoading`/`isError` in the same file. Paths elide `apps/web/src/app/dashboard/` as `…/`.

## 2. Current state, element by element

State legend: `—` prop-driven; `L/E` loading and error inside; `p` pending; `d` unsaved draft; `q` query-driven.

| # | File:line | What it is | Job | px | Trigger | States | Verdict |
|---|---|---|---|---|---|---|---|
| 1 | `…/admin/providers/_components/remove-account-dialog.tsx:54` | Remove provider account | decision | 448 | provider card → Remove | p | keep (→ resource.delete) |
| 2 | `…/admin/providers/code/github/_components/github-manual-dialog.tsx:96` | GitHub App, manual fields | form | 512 | github page → manual | p | sheet (integration.connect) |
| 3 | `…/admin/providers/code/github/_components/github-pat-dialog.tsx:57` | GitHub PAT connect | form | 512 | github page → token | p | sheet (integration.connect) |
| 4 | `…/admin/providers/code/gitlab/gitlab-view.tsx:222` | GitLab token connect | form | 512 | gitlab page → Connect | p | sheet (integration.connect) |
| 5 | `…/admin/providers/dns/cloudflare/_components/cloudflare-add-dialog.tsx:72` | Add CF account | form | 512 | CF page → Add account | p | sheet (integration.connect) |
| 6 | `…/admin/providers/dns/cloudflare/_components/cloudflare-configure-dialog.tsx:84` | CF account capabilities | form | 448 | CF row → Configure | p | sheet (integration.connect) |
| 7 | `…/admin/providers/dns/cloudflare/[providerId]/_components/record-dialog.tsx:133` | DNS record create/edit | form | 448 | records tab → Add / row edit | p | sheet (dns.record) |
| 8 | `…/admin/providers/dns/cloudflare/[providerId]/_components/tunnel-dialogs.tsx:83` | Create tunnel | form | 448 | tunnels tab → Create | p | sheet (dns.tunnel) |
| 9 | `…/deployments/_components/deployment-run-panel.tsx:239` | Cancel a run | decision | 384 | run panel → Cancel | p | merge (deployment.cancel) |
| 10 | `…/deployments/_components/deployment-run-panel.tsx:274` | Roll back a run | decision | 384 | run panel → Roll back | p | merge (deployment.rollback) |
| 11 | `…/deployments/deployments-view.tsx:676` | Cancel a run (again) | decision | 384 | row menu → Cancel | p | merge (deployment.cancel) |
| 12 | `…/deployments/deployments-view.tsx:711` | Roll back a run (again) | decision | 384 | row menu → Roll back | p | merge (deployment.rollback) |
| 13 | `…/projects/[projectId]/services/[serviceId]/_components/service-actions.tsx:262` | Cancel a run (third copy) | decision | 384 | masthead → Cancel | p | merge (deployment.cancel) |
| 14 | `…/projects/[projectId]/services/[serviceId]/_components/service-actions.tsx:298` | Roll back (third copy) | decision | 384 | masthead → Roll back | p | merge (deployment.rollback) |
| 15 | `…/docker/_components/container-detail-modal/container-detail-modal-content.tsx:129` | Container detail, 13 tabs | detail | 96dvw×85dvh | containers row → open | L/E/p | route `/docker/containers/[id]` |
| 16 | `…/docker/_components/container-detail-modal/container-file-dialogs.tsx:34` | Rename file/folder | form | 448 | files tab → Rename | — | sheet (container.filePrompt) |
| 17 | `…/docker/_components/container-detail-modal/container-file-dialogs.tsx:90` | Create folder | form | 448 | files tab → New folder | — | sheet (container.filePrompt) |
| 18 | `…/docker/_components/container-detail-modal/container-file-dialogs.tsx:143` | Edit file (textarea) | form | 92vw×70vh | files tab → Edit | d | sheet (container.filePrompt) |
| 19 | `…/docker/_components/docker-confirm-dialog.tsx:39` | Generic Docker confirm | decision | 384 | 3 call sites | p | merge (resource.delete) |
| 20 | `…/docker/_components/docker-image-detail-modal.tsx:153` | Image detail, 4 tabs | detail | 96dvw×85dvh | image ref → open | L/E | route `/docker/images/[imageId]` |
| 21 | `…/docker/_components/docker-network-detail-modal.tsx:80` | Network detail, 3 tabs | detail | 96dvw×85dvh | storage → network row | L/E | route `/docker/storage?network=` |
| 22 | `…/docker/_components/docker-volume-detail-modal.tsx:73` | Volume detail, 3 tabs | detail | 96dvw×85dvh | storage → volume row | L/E | route `/docker/storage?volume=` |
| 23 | `…/docker/images/_components/prune-images-dialog.tsx:57` | Prune images | decision | 384 | images page → Prune | p/E | keep (docker.prune, typed > 5) |
| 24 | `…/nodes/_components/add-node-dialog.tsx:177` | Add node + token reveal | form+detail | 672 | nodes page → Add node | p | sheet (node.add) |
| 25 | `…/nodes/_components/node-lifecycle-dialog.tsx:179` | Drain / offline / remove node | decision | 384 | node row menu | p | keep (node.lifecycle) |
| 26 | `…/operations/_components/approval-review-dialog.tsx:77` | Read + decide an approval | decision | 384 | inbox → Review | L/E/p | keep (ops.approvalDecision) |
| 27 | `…/operations/audit/_components/resource-history-dialog.tsx:48` | One resource's history | detail | 768 | audit row → History | L/E | route `/operations/audit?resource=` |
| 28 | `…/operations/delivery/_components/channel-dialog.tsx:112` | Add/edit channel | form | 384 | delivery → Add channel | p | sheet (channel.createEdit) |
| 29 | `…/projects/[projectId]/services/[serviceId]/configuration/environment/_components/env-editor-toolbar.tsx:180` | Import env file | form | 576 | env editor → Import | p | sheet (env.import) |
| 30 | `…/projects/[projectId]/services/services-view.tsx:536` | Delete service | decision | 448 | services row → Delete | p | merge (resource.delete) |
| 31 | `…/projects/_components/ConfirmDialog.tsx:37` | Generic confirm, 3 sites | decision | 448 | env delete, domain delete, template delete | p | merge (resource.delete) |
| 32 | `…/projects/_components/CreateServiceWizard.tsx:191` | 7-step service creation | form | 672 | services page → Create | d/p | route `/projects/[p]/services/new` |
| 33 | `…/projects/_components/domains/AddDomainDialog.tsx:78` | Add domain | form | 448 | **no call site** | — | delete |
| 34 | `…/projects/_components/domains/DomainDialogs.tsx:101` | Make domain primary | decision | 512 | **no call site** | — | delete |
| 35 | `…/projects/_components/domains/DomainDialogs.tsx:144` | Remove domain | decision | 512 | **no call site** | — | delete |
| 36 | `…/projects/_components/domains/DomainVerificationSteps.tsx:193` | DNS verification steps | detail | 512 | **no call site** | — | delete |
| 37 | `…/projects/_components/environments/EnvironmentFormDialog.tsx:106` | Create/edit environment | form | 512 | environments → New / Edit | p | sheet (environment.createEdit) |
| 38 | `…/projects/_components/environments/PromoteEnvironmentDialog.tsx:64` | Promote to another env | decision | 512 | environment → Promote | p | keep (env.promote) |
| 39 | `…/projects/_components/environments/VariableTemplatesCard.tsx:87` | Variable template create/edit | form | 512 | template card → New | p | sheet (variableTemplate.createEdit) |
| 40 | `…/projects/_components/list/project-dialogs.tsx:51` | Create/edit project | form | 384 | projects → New / Edit | d/p | sheet (project.createEdit) |
| 41 | `…/projects/_components/list/project-dialogs.tsx:165` | Delete project (**typed**) | decision | 448 | project row → Delete | p | keep (resource.delete typed) |
| 42 | `…/projects/_components/service-network/ProvisionRecordDialog.tsx:86` | Provision DNS record | form | 512 | service network card | p | merge (dns.record) |
| 43 | `…/projects/_components/team/InviteMemberDialog.tsx:64` | Invite to project | form | 448 | team → Invite | p | merge (member.invite) |
| 44 | `…/projects/_components/team/ChangeRoleDialog.tsx:40` | Change project role | decision | 448 | team row → role | p | merge (access.roleChange) |
| 45 | `…/settings/roles/_components/role-dialog.tsx:183` | Role editor, 20 permissions | form | 672 | roles page → New / Edit | p | route `/settings/access/roles/[id]` |
| 46 | `…/settings/secrets/secrets-view.tsx:339` | Rotate / retire generation | decision | 384 | secrets page | p/q | keep (security.credentialRevoke) |
| 47 | `…/settings/users/_components/change-role-dialog.tsx:55` | Change platform role | decision | 384 | users row → role | p | keep (access.roleChange) |
| 48 | `…/settings/users/_components/invite-user-dialog.tsx:136` | Invite user + one-time link | form | 384 | users page → Invite | p | keep (member.invite) |
| 49 | `…/settings/users/_components/request-approval-dialog.tsx:62` | Ask for approval (1 field) | form | 384 | refusal → Ask approval | p | sheet (access.requestApproval) |
| 50 | `…/settings/users/_components/sessions-dialog.tsx:48` | Device/session list | detail | 672 | users row → Sessions | L/E/p | route `/settings/account/sessions` |
| 51 | `…/settings/users/_components/user-dialogs.tsx:45` | Ban user | decision | 384 | users row → Ban | p | keep (access.accountAction) |
| 52 | `…/settings/users/_components/user-dialogs.tsx:151` | Impersonate user | decision | 384 | users row → Act as | p | keep (access.accountAction) |
| 53 | `…/settings/users/_components/user-dialogs.tsx:225` | Set temporary password | form | 384 | users row → Password | p | sheet (user.setPassword) |
| 54 | `…/webhooks/_components/rule-dialog.tsx:127` | Auto-deploy rule, 8 inputs | form | 384 | webhooks → New rule | p | route `/settings/integrations/webhooks/[id]` |
| 55 | `components/account/danger-zone-card.tsx:72` | Delete account | decision | 384 | account → Delete | p | keep (account.delete typed) |
| 56 | `components/dashboard/keyboard-shortcuts.tsx:133` | Shortcut reference | detail | 448 | ⌘/ | — | sheet (system.help) |
| 57 | `components/forms/confirm-destructive.tsx:80` | Generic confirm (good one) | decision | 384 | **0 importers** | p/E | becomes `DecisionDialog` |

**Job split:** 24 decision, 25 form, 8 detail (`Dialog`); 3 decision (`AlertDialog`); 1 palette,
1 overlay. Forms are 25 of 59 dialog-family surfaces — the wave-3 rule ("modal = decision") is
violated by 42%. **Size split:** 22 at 384 px, 13 at 448, 11 at 512, 1 at 576, 4 at 672, 1 at 768,
4 at 96dvw×85dvh, 1 at 92vw×70vh. All 57 carry a title and a description — labelling is the one
thing this system gets uniformly right. Only 7 read their own data (`15,20,21,22,26,27,46,50`); the
other 50 are prop-driven and cannot show their own failure.

**Alert and palette roots:** 58 `channel-grid.tsx:261` delete channel — merge; 59/60
`security-cards.tsx:739,1092` revoke key / disable 2FA — merge; 61 `command-palette.tsx:206` — keep;
62 `auth/signin/page.tsx:84` "Signing you in" blocker — delete, it is a page state, not a modal.

**Popovers (exempt, 5 roots):** `searchable-select.tsx:81` and `autocomplete-field.tsx:72` are
combobox implementations of a form control; `logs-tab/index.tsx:135` is a log filter;
`notification-inbox.tsx:26` is the bell panel; `TanStackDevTools.tsx:1244` is dev-only. None traps
focus or holds a decision.

## 3. Target specification

Two components, one prop surface each, from `04-components.md` §2.

**`DecisionDialog`** — `{ level: 'none'|'consequence'|'typed', title, objectName, confirmLabel,
consequence?, blockedReason?, error?, pending?, onConfirm, onOpenChange }`. 448 px (`consequence`) /
512 px (`typed`); Cancel first in DOM, so focus never lands on the destructive button; Esc and overlay
always cancel; `pending` blocks every close path and both buttons; failure keeps it open with `error`;
`typed` requires the exact `objectName` and is the only place an input may `autoFocus`; focus returns
to the trigger.

**`FormSheet`** — `{ open, onOpenChange, title, side: 'right'|'bottom', variant: 'form'|'detail',
describe?, footer, onDiscard?, children }`. 480 px right on desktop, full-width bottom below 768 px;
sticky header/footer, one scrolling body; focus on the first field, never the save button; Esc/overlay
on a dirty sheet raises `onDiscard`; `pending` blocks dismissal; `footer` submits via `form=` id;
state clears on close by design, not by unmount accident.

**The 11 `DecisionDialog` shapes that survive** (24 call sites, from 27 today):

| Shape | Level | Replaces |
|---|---|---|
| `deployment.cancel` | consequence | 3 sites (`run-panel:239`, `deployments-view:676`, `service-actions:262`) |
| `deployment.rollback` | consequence + target select | 3 sites |
| `resource.delete` | consequence; typed for project | project delete, service delete, provider account, channel, dead domain dialogs (6 live sites) |
| `access.roleChange` | consequence | platform + project role dialogs |
| `access.accountAction` | consequence | ban, impersonate |
| `account.delete` | typed (email) | `danger-zone-card.tsx:72` |
| `node.lifecycle` | consequence | drain / offline / remove |
| `docker.prune` | typed when count > 5 | `prune-images-dialog.tsx:57` |
| `ops.approvalDecision` | consequence + reason | `approval-review-dialog.tsx:77` |
| `security.credentialRevoke` | consequence | retire generation, revoke key, disable 2FA |
| `env.promote` | consequence + target select | `PromoteEnvironmentDialog.tsx:64` |

**The 14 `FormSheet` shapes** (22 sites): `project.createEdit`, `environment.createEdit`,
`member.invite` (scope: project/platform — merges 2), `integration.connect` (provider slot, 5 sites),
`dns.record` (merges 2), `dns.tunnel`, `channel.createEdit`, `container.filePrompt` (3 sites),
`env.import`, `variableTemplate.createEdit`, `user.setPassword`, `access.requestApproval`, `node.add`
(detail variant, token reveal), `system.help` (detail variant).

**Nine dialogs become routes**: container detail (13 tabs), image detail (4 tabs), network detail,
volume detail, sessions, role editor, service creation wizard, webhook rule editor, resource history —
all under the wave-3 page map, all new paths, so no 308.

**Deleted:** the four domain dialogs (33–36) — zero call sites, one orphan test — plus the three
confirm forks (`projects/ConfirmDialog.tsx`, `docker-confirm-dialog.tsx`,
`containers-action-confirm.tsx`). `components/forms/confirm-destructive.tsx` survives as the
`DecisionDialog` implementation, already carrying the Cancel focus the rest lack.

**Resulting anatomy:** 62 modal surfaces → 9 routes, 24 decision sites, 22 sheet sites, 1 palette,
plus 4 dead dialogs, 1 dead fork and 1 overlay deleted. Every remaining modal is 448–512 px or a
480 px sheet.

## 4. Defect ledger

| # | Defect | Evidence | User-visible consequence |
|---|---|---|---|
| D1 | **57 dialogs, 0 sheets.** The `Sheet` primitive ships and is used only by the sidebar. | `grep -rl shadcn/sheet apps/web/src` = 0; `sidebar.tsx:12` | Every form, including 7-step creation, appears as a centred card; no side-by-side work, no bottom sheet on a phone |
| D2 | **25 forms in modals, 24 of them creation/edit.** | table §2 | A creation is a dead end: no URL, no back button, no refresh, no share |
| D3 | **0 of 57 dialogs are URL-keyed.** Only the deployments run *panel* reads `useSearchParams` (`deployments-view.tsx:114`); every dialog is `useState`. | grep `useSearchParams` in dialog files = 0 | Closing or refreshing loses the surface; support cannot link to "the dialog where it fails" |
| D4 | **Only 2 of 27 decisions require typing.** | `project-dialogs.tsx:162-163`; `prune-images-dialog.tsx:43-45` | Deleting an account, a service, a provider account or banning a user is one click away from `onConfirm` |
| D5 | **Every dialog dismisses on Esc and overlay, including destructive and dirty ones.** No site overrides Radix. | 0 `onInteractOutside` / `onEscapeKeyDown` in `apps/web/src`; base at `vendor/…/dialog.tsx:50` | A stray click drops a half-filled 7-step wizard or a 20-permission role edit |
| D6 | **No dialog has a dirty guard.** | `isDirty` appears twice in the whole app, both in `configuration/provider/provider-view.tsx:278-279` | Esc on a dirty form silently discards; no prompt, no recoverable draft |
| D7 | **State dies on close by unmount.** The wizard is mounted only while open. | `services-view.tsx:526-533`; `EnvironmentFormDialog.tsx:89-90` | Step index, runner choice, sub-services, domains: all lost, no warning |
| D8 | **Focus lands on the field, or nowhere useful.** 3 explicit `autoFocus`; one is a creation dialog focusing its first input. The only correct one is dead. | `project-dialogs.tsx:86`, `container-file-dialogs.tsx:61,114`, `confirm-destructive.tsx:135` (0 importers) | Varies per dialog; violates `04-components.md` §1 "Form fields never autoFocus"; screen-reader users get no stable entry point |
| D9 | **A decision dialog with no action button at all.** | `approval-review-dialog.tsx:77-114` has no footer | The only way out of "Review approval" is X or Esc; nothing says "cancel" |
| D10 | **Four dialogs are unreachable.** | `AddDomainDialog.tsx` (only a `.test.ts` imports it), `DomainDialogs.tsx` ×2, `DomainVerificationSteps.tsx` | 4 surfaces maintained, tested, styled, and never rendered |
| D11 | **Forms at 384 px.** | `rule-dialog.tsx:133` (8 inputs), `invite-user-dialog.tsx:142`, `channel-dialog.tsx:118`, `project-dialogs.tsx:57` | Fields stack one word wide; the rule editor scrolls inside the smallest dialog in the app |
| D12 | **A page in a dialog.** The container modal is 13 tabs at 96dvw×85dvh and holds its own file prompts and confirms. | `container-detail-modal-content.tsx:129`, `container-file-dialogs.tsx:34-143` | Deep-linking, back, refresh and detail-page affordances are all lost; mobile gets a near-fullscreen card with no URL |
| D13 | **Three confirm forks + 3 `AlertDialog` sites for one job.** | `ConfirmDialog.tsx` (3 sites), `docker-confirm-dialog.tsx` (3), `containers-action-confirm.tsx` (1), `alert-dialog` (3) | The consequence sentence, the button order and the typed policy differ per area; only one fork has Cancel focus |
| D14 | **Nested dialogs: 0.** All 57 roots are siblings — the container's file dialogs render *after* `</Dialog>` | `container-detail-modal-content.tsx:194-196` | No defect today; D12 is the trap that would create one the moment a tab opens a dialog |

## 5. New features & actions (not in wave 3)

- **N1 `confirmPolicy(resource)`** — one table deciding `none`/`consequence`/`typed` per object kind
  (project, account, credential, prune > 5, service, node), read by `DecisionDialog`. S.
- **N2 dismissal guard while `pending`** — `onEscapeKeyDown`/`onInteractOutside` call `preventDefault`
  during a mutation. S.
- **N3 URL-keyed dialogs** — `?dialog=delete-project&id=…` on the 24 decision sites. M.
- **N4 one-time reveal state** — a sheet undismissable until "I saved it" (node token, invite link,
  temp password). S.

## 6. Acceptance criteria + cross-slice notes

1. `grep -rl shadcn/sheet apps/web/src` ≥ 8; `grep -rl shadcn/alert-dialog` = 0.
2. No `Dialog` contains `<form` or more than two inputs, except `DecisionDialog`'s typed input.
3. Every `DecisionDialog`: Esc/overlay cancels and never confirms; initial focus on Cancel; destructive
   button disabled while `pending`; failure keeps the dialog open with `error`.
4. Typed confirmation on project delete, account delete, credential revoke, prune > 5; single-click
   delete gone from services, providers, nodes and channels.
5. All nine route conversions ship with no 308 and land with `?tab=` state; no dialog contains tabs, none
   exceeds 512 px except the 480 px sheet, and focus returns to the trigger on every close path.
6. The four dead domain dialogs and their orphan test leave with the fork deletions; Esc on a dirty
   sheet renders the discard prompt rather than dropping input.

Cross-slice: slice 18 owns field labels/errors inside these containers; slice 19 turns the typed
policy into N1; slices 36 and 39 own the focus-return test and bottom-sheet behaviour; slice 01
re-crawls after the nine conversions. `04-components.md` §6.6 is enforced here for decisions only;
the sheet's first-field focus is the documented exception.
