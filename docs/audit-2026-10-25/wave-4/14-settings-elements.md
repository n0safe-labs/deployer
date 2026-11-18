# 14 — Settings, element by element

Settled upstream, not reopened: `wave-3/REWORK.md` §4.4 (card grid, `SettingsCard`, `maintenance`
and "Configured elsewhere" deleted; `/settings` survives as a one-column row index) and
`wave-3/28-settings.md` (two audiences, three account routes, one lamp per page, `?tab=review`,
`/settings/integrations` out of `/admin/providers`).

## 1. Scope & method

Enumerated from the tree: **18 `route.info.ts`** under this lens — 6 in `app/dashboard/settings/**`
(root, account, node, roles, secrets, users) and 12 in `app/dashboard/admin/providers/**` (landing,
code, github, gitlab, docker-hub, dns, cloudflare, cloudflare/[providerId], route53, google-dns,
github/callback, github/install-callback).

| Thing | Count | Evidence |
|---|---|---|
| Catalogue entries / permission `null` | 7 / 2 | `_hooks/use-settings-areas.ts:66-137` |
| Distinct capability gates | 4 | `settings:manage` ×3, `role:read`, `platform.secret:read` |
| Hub headings / cards, admin vs viewer | 3 / 10 vs 5 | `settings-view.tsx:59,77,100` |
| `Card` roots on `/settings/account` | 14 | `account/page.tsx` + `profile-form.tsx:129,265` |
| Cards in the credential block | 10 | `account/page.tsx:87-105` |
| Exported security cards | 6 | `components/account/security-cards.tsx` (1259 lines) |
| Node form fields / summary tiles | 10 / 11 | `node-config-form.tsx`, `node-config-card.tsx:110-227` |
| Users table columns / filters / dialogs | 5 / 3 / 7 | `users-view.tsx:268-348,464-543,736-833` |
| Roles table columns | 5 | `roles-view.tsx:171-179` |
| Secrets table columns | 5 | `secrets-view.tsx:263-272` |
| Integration rows | 6 | `integration-list.tsx:160-222` |

## 2. Current state, element by element

`target` uses this slice's addresses: `/settings` row index, `/settings/account`,
`/account/security`, `/account/sessions`, `/settings/node`, `/settings/secrets`,
`/settings/integrations`. Wave 3 wrote the account children under `/settings/account/*`; the prefix is
slice 25's, the page is the same.

| row | target | renders | capability gate | verdict |
|---|---|---|---|---|
| hub group "Your account" | `/settings` | heading + 1 card in a `md:grid-cols-2 xl:grid-cols-3` grid (`settings-view.tsx:64`) | none | rewrite to rows |
| hub group "This platform" | `/settings` | heading + up to 6 cards, same grid (`:77-98`) | per-area | rewrite to rows |
| hub group "Configured elsewhere" | `/settings` | 3 hardcoded cards with a `why` sentence (`:100-131`) | none | delete → one link row |
| `account` | `/settings/account` | card "Account" | `null` (`:75`) | keep |
| `users` | `/settings/users` | card "Users & access" | `settings:manage` (`:85`) | keep |
| `roles` | `/settings/roles` | card "Roles" | `role:read` (`:95`) | keep area, fix gate |
| `secrets` | `/settings/secrets` | card "Secrets" | `platform.secret:read` (`:105`) | keep; absent from rail |
| `node` | `/settings/node` | card "This node" | `settings:manage` (`:115`) | keep area, fix gate |
| `integrations` | `/settings/integrations` | card + live status line (`:89-93`) | `null` (`:125`) | keep; leaks to viewers |
| `maintenance` | `/settings` | card "Maintenance" pointing at the hub itself (`:127-135`) | `settings:manage` (`:135`) | delete |
| hub filter / search | `/settings` | **absent** — no input rendered | — | wave-3 feature 1, unbuilt |
| account header | `/settings/account` | `PageHeader` with no badges (`page.tsx:55-59`) | session | rewrite |
| profile card | `/settings/account` | avatar, name field, disabled email, 2 cards (`profile-form.tsx:127-262`) | session | keep |
| account details card | `/settings/account` | user ID (8 chars), email status, role, member-since (`:265-329`) | session | merge/trim |
| preferences + push | `/settings/account` | `ModeToggle` row (`page.tsx:64-81`) and a push-notification card block (`:84`) | session | keep both |
| 2FA posture + enrolment | `/account/security` | password → `otpauth://` → 6-digit confirm, backup codes (`security-cards.tsx:1052-1258`) | session | keep, split route |
| 2FA disable | `/account/security` | `AlertDialog`, **no password/passkey field** (`:1105-1130`) | session | rewrite |
| passkeys list | `/account/security` | table 5 col, `overflow-hidden` (`:257`), delete with no confirm (`:299-304`) | session | keep table, add confirm |
| email change | `/account/security` | one input + "Request change", `id="change-email"` (`change-email-card.tsx:57`) | session | keep |
| password change | `/account/security` | 3 inputs, `revokeOtherSessions: false` hardcoded (`change-password-card.tsx:60`) | session | rewrite |
| step-up card | `/account/security` | 3 text states + verify button, full reload (`step-up-card.tsx:52,85-99`) | session | merge into header |
| devices table | `/account/sessions` | 5 col, `overflow-hidden` (`:417`), "This device" badge (`:440-444`) | session | keep |
| device revoke | `/account/sessions` | icon button, **no dialog** (`:486-490`) | session | rewrite |
| sign out everywhere else | `/account/sessions` | outline button, no confirm (`:382-396`) | session | rewrite |
| API keys table | `/account/sessions` | 6 col, derived state (`:521-530`), 90-day fixed (`:559`) | session | keep, add scopes/expiry |
| API key create | `/account/sessions` | name input + button, copy-once alert (`:613-671`) | session | keep |
| API key revoke | `/account/sessions` | `AlertDialog` with consequence sentence (`:739-793`) | session | keep |
| connected accounts | `/account/sessions` | badges only, no connect/disconnect (`:846-866`) | session | rewrite |
| agent connections | nowhere | `AgentConnectionsCard` exported, rendered only in devtools (`:884`; `devtools/plugins/connections-panel.tsx:179`) | session | delete or place |
| data export | `/settings/account` | one button → JSON blob (`data-export-card.tsx:26-65`) | session | merge row |
| delete account | `/settings/account` | phrase `delete my account` + dialog (`danger-zone-card.tsx:29,72-129`) | session | keep |
| node identity section | `/settings/node` | "Identity & address" wrapping `NodeNetworkConfig` (`node-view.tsx:49-54`) | `settings:manage` card / admin role page | delete (§REWORK) |
| node config editor | `/settings/node` | 10 fields inline (not a dialog) | `settings:manage` | keep, fix fields |
| node config summary | `/settings/node` | 11 tiles incl. masked DB URL (`node-config-card.tsx:110-227`) | same | keep |
| node DB test | `/settings/node` | URL input + test → inline result panel (`database-test-card.tsx:28-125`) | same | keep |
| node save feedback | `/settings/node` | success toast only (`use-node-config-form.ts:83-85`) | same | rewrite |
| secrets inventory | `/settings/secrets` | one card per secret, 5-col table (`secrets-view.tsx:197-331`) | `platform.secret:read` | keep |
| rotate / retire | `/settings/secrets` | header action + per-generation buttons, confirm dialog (`:169-180,238-260,339-405`) | `platform.secret:rotate` / `:retire` | keep |
| secret references | `/settings/secrets` | `SecretReferencePicker` (`:334-337`) | same read | keep |
| users header + badge | `/settings/users` | total count, invite, refresh (`users-view.tsx:361-397`) | `settings:manage` | keep, fix badge |
| role explainer | `/settings/users` | `<dl>` of every platform role (`:400-412`) | `settings:manage` | merge into Roles |
| pending invitations | `/settings/users` | own card above the table (`:414`) | `settings:manage` | keep |
| people / review toggle | `/settings/users` | two buttons writing `?view=` (`:418-443`) | `settings:manage` | rewrite to `?tab=review` |
| people table | `/settings/users` | 5 col + `rowActions`, sticky header (`:553-698`) | `settings:manage` + per-action `useCan` | keep |
| users filters | `/settings/users` | search (submit), role, status, all in URL (`:63,464-543`) | `settings:manage` | keep |
| roles table | `/settings/roles` | 5 col, `<details>` capability list, "Ordered strongest first" (`:152`) | `role:read` card / `settings:manage` page | keep, drop claim |
| role editor | `/settings/roles` | `RoleDialog` create/edit with capability diff (`:301-319`) | `role:write` | keep |
| role delete | `/settings/roles` | `ConfirmDestructive`, blocked when held (`:322-365`) | `role:write` | keep |
| integrations strip | `/settings/integrations` | 4 `StatStripItem`s (`providers/page.tsx:42-67`) | admin role only (`admin/layout.tsx:43`) | keep |
| integration rows | `/settings/integrations` | 6 rows: GitHub, GitLab, Docker Hub, Cloudflare, Route 53, Google DNS (`integration-list.tsx:160-222`) | admin role | rewrite (3 are planned) |

### 2b. Node form fields (10 fields, 8 rows) — `node-config-form.tsx`

| field | control | hint present | verdict |
|---|---|---|---|
| Node ID | `Input`, editable (`:52-65`) | yes | delete (identity is a read) |
| Strategy | `select` local/remote (`:71-84`) | yes | keep |
| Region / Zone / Version | three bare `Input`s, no hint (`:85-117`) | no | keep as one 3-col group |
| Roles | comma-separated text (`:118-132`) | yes | rewrite to multi-select |
| Routing mode | `select`, empty = "Default" (`:133-152`) | yes | keep |
| Consistency mode | `select`, empty = "Default" (`:153-171`) | yes | keep |
| Database URL | password input + reveal (`:173-212`) | yes | keep |
| Mesh URLs | `Textarea`, one per line (`:213-228`) | yes | keep |

## 3. Target specification

Anatomy, in order, per target route; every "delete" is a wave-3 decision applied to a named element.

**`/settings`** — one column, no grid. `PageHeader` + one filter input (label, description,
synonyms) + four groups of `SettingsRow`: `YOUR ACCOUNT` (1), `THIS PLATFORM` (up to 5),
`LIVES ELSEWHERE` (one 4-link line). Each row: 36px, icon, title, description on one line, live
fact right-aligned in `data` type. Deleted: `SettingsCard`, the three `md:grid-cols-2
xl:grid-cols-3` wrappers, the `why=` copy, `maintenance`, `_utils/maintenance.ts` + test, and the
`/dashboard/settings/maintenance` redirect (`middlewares/WithLegacyRedirects.ts:24`).

**`/settings/account`** — profile card, preferences row, data-export row, delete row. Nothing that
mutates a credential; `Account Details` keeps member-since and role only.

**`/account/security`** — header badges (`Password set`, `2FA on`, `2 passkeys`) instead of
`SecurityPostureCard`; then email, password (with the session-choice pair), 2FA enrolment, passkey
table, step-up row, recent activity. `StepUpCard` becomes one inline row in the header block.

**`/account/sessions`** — devices (add last-seen, "This device" stays disabled), "sign out everywhere
else" behind the same confirm as a single revoke, API keys (scopes column, expiry picker, one derived
state), connected accounts with a real link/unlink.

**`/settings/node`** — header, persisted-vs-running banner (or nothing), configuration summary +
editor, database test. `Identity & address` is deleted; `nodeId` becomes a read-only tile linking to
`/nodes/[nodeId]`.

**`/settings/secrets`** — structure unchanged; the "Settings → Account" pointer in the confirm dialog
becomes a link (D11). **`/settings/integrations`** — 3 connectable rows (GitHub, GitLab, Cloudflare)
with status + primary action; the 3 unimplemented (Docker Hub, Route 53, Google DNS) collapse into one
muted line, and the page joins the settings layout so the strip does not vanish on arrival.

**`/settings/users` and `/settings/roles`** — slice 15's content; this slice moves the review lens to
`?tab=review` and drops the role explainer `<dl>` that Roles duplicates.

## 4. Defect ledger

| # | defect | evidence | user-visible consequence |
|---|---|---|---|
| D1 | `maintenance` row links to the hub it is already on | `use-settings-areas.ts:127-135` (`route: AuthDashboardSettings`) | clicking "Maintenance" reloads Settings and changes nothing; the row advertises a page that does not exist |
| D2–D3 | Hub is a 3-up card grid whose third group restates the rail | `settings-view.tsx:64,82,105`; `:100-131` | 10 cards of equal weight across three grids; network/fleet/projects appear twice in one navigation and the `why=` sentence is read once |
| D4 | Node keeps an "Identity & address" section | `node-view.tsx:49-54` | the page promises "configuration, database, restart" and opens with a network widget that belongs to Network |
| D5 | Device revoke is one click, no confirm | `security-cards.tsx:486-490` vs key revoke `:739` | a mis-tap on the 5th column signs out a colleague mid-deploy with no undo and no dialog |
| D6 | `useIsPlatformAdmin` gates a capability-gated area | `node-view.tsx:14,25,27-38`; `_components/use-is-admin.ts` | a custom role holding `settings:manage` sees the node row in the hub and is refused by the page |
| D7 | Password change cannot revoke other sessions | `change-password-card.tsx:60` (`revokeOtherSessions: false`) | after a suspected compromise the operator must change the password *and then* find the Sessions page; nothing on the form says so |
| D8 | API keys have no scopes and a fixed 90-day life | `security-cards.tsx:556-560`; table `:689-801` | a read-only CI token is indistinguishable from a deploy token, and every key dies on the same schedule |
| D9 | Expiry column renders "never", which creation cannot produce | `security-cards.tsx:727-730` vs `:559` | the table advertises a state the form cannot create — a reader concludes non-expiring keys are possible |
| D10 | `?view=review` instead of `?tab=` | `users-view.tsx:435,438,445`; zero `tab=` params in `app/dashboard/settings` | the review lens cannot be addressed the way every other settings tab is, and a future tab bar cannot host it |
| D11 | Secrets dialog points "Settings → Account" with no link | `secrets-view.tsx:370-371` | the operator is told to prove a passkey and given a page name to hunt for, mid-dialog |
| D12 | Integrations gate disagrees with its catalogue entry | catalogue `permission: null` (`use-settings-areas.ts:125`) vs `admin/layout.tsx:43-58` | a viewer sees an Integrations card and a strip tab; both open a page that refuses them |
| D13 | Roles gate disagrees, the other way | catalogue `role:read` (`:95`) vs page `settings:manage` (`roles-view.tsx:60`) | a role that can read the catalogue is shown the row and lands on "Not for this account" |
| D14 | Node gate disagrees with both | catalogue `settings:manage` (`:115`) vs page role check (`node-view.tsx:25`) | two different populations see the row and only one can use the page |
| D15 | `SettingsArea.reason` is computed and never rendered | `use-settings-areas.ts:148-156`; zero call sites outside the hook | a denied area simply vanishes; the account is never told which capability would unlock it |
| D16 | `/settings/secrets` is in the catalogue but not in the rail or palette | `navigation.ts:280-390` has no Secrets item; palette is nav-only (`command-palette.tsx:61-70`) | the only ways in are the hub card and the strip on another settings page; ⌘K "secrets" finds nothing |
| D17 | Integrations leaves the settings shell | `settings-nav.tsx:26-31` links `AuthDashboardAdminProviders`, which renders under `admin/providers/layout.tsx` | clicking the tab removes the settings strip and swaps the layout; there is no way back except the rail |
| D18 | Roles claims "Ordered strongest first" with no sort | `roles-view.tsx:152` vs `:71-73` (filter only) | the catalogue order is whatever the API returned; a reader trusts a ranking that was never applied |
| D19 | Users badge counts the unfiltered total | `users-view.tsx:366-371` | filtering by role "admin" still shows "240 accounts"; only a search changes the number |
| D20 | Passkey delete has no confirm while API-key revoke does | `security-cards.tsx:299-304` | losing the last passkey silently removes the ability to approve agent writes, with no dialog |
| D21 | 2FA disable asks for nothing but a dialog click | `security-cards.tsx:1105-1130` | settled friction (wave-3 28) says password/passkey; today a walked-away session can remove the second factor |
| D22 | `AgentConnectionsCard` has no settings surface | `security-cards.tsx:884`; only `devtools/plugins/connections-panel.tsx:179` | "what can get into this account" omits every authorised AI agent |
| D23 | Two full `window.location.reload()` calls from cards | `security-cards.tsx:1068`; `step-up-card.tsx:52` | a 2FA or step-up success discards any unsaved state on the page and re-downloads 14 cards |

## 5. New features & actions

Only items wave-3 28 did not name.

| # | capability | user value | surface | data / API | effort |
|---|---|---|---|---|---|
| 1 | **Account section deep links** (`/account/security#2fa`, `#passkeys`, `#step-up`) and a `?section=` scroll target | the four places that say "Settings → Account" become one click; the account page stops being a 14-card scroll | `/account/security`, `/settings/secrets`, dialog copy | none — anchor ids + `scrollIntoView` | S |
| 2 | **Backup-code ledger** ("7 of 10 unused", regenerating requires the password) | an operator learns the codes are nearly spent before the authenticator is lost | account security, 2FA block | `twoFactor` plugin backup-code count; no new store | S |
| 3 | **Passkey row truth**: rename + last-used date + "passwordless" flag, count in the header | telling a stale laptop passkey from the phone in your pocket | account security, passkey table | passkey `name`/`createdAt` exist; add `lastUsedAt` | M |
| 4 | **Integrations check ledger**: last-verified timestamp per row, "verify all", stale badge after 7 days | "Configured" stops being a permanent claim; the operator knows when it was true | `/settings/integrations` | extend `useCheckProviderState` to Git rows; store `checkedAt` | M |
| 5 | **Export-before-delete** inside the delete dialog (offer the JSON download as the first step) | a deletion that cannot be undone offers the one thing that undoes its data loss | `/settings/account` danger zone | reuse `useExportSelfData` | S |

## 6. Acceptance criteria + cross-slice notes

1. `/settings` renders zero `SettingsCard` and zero `md:grid-cols-2` wrappers; every row links to a
   route other than `/settings`. The catalogue has 6 entries and `grep -rn "settings/maintenance"`
   returns only the deleted redirect.
2. For each of the 6 areas, the gate used by the nav row, the hub row and the page body is the same
   expression (three fail today: D12–D14); a test asserts one gate per area.
3. Every hidden area renders a muted line naming its capability (the existing `reason` field), and
   `grep -rn "useIsPlatformAdmin" app/dashboard/settings` returns nothing.
4. Device revoke and "sign out everywhere else" open a confirm naming the device; the current device
   remains unclickable; API-key revoke keeps its consequence sentence.
5. Password change offers "also sign out other devices" and states the default in the description.
6. API keys carry a scope selector and an expiry picker; the "never" cell is reachable only when
   the picker offers it.
7. `/settings/secrets` appears in both the rail and ⌘K; the strip count equals the hub's visible row
   count for admin and viewer.
8. Clicking Integrations from the settings strip leaves the strip rendered, and no settings surface
   calls `window.location.reload()`.

Cross-slice: slice 15 owns People/Roles content and the tab bar (this slice only renames the review
lens); slice 16 owns DNS providers beside zones, so three `integration-list.tsx` rows and
`secrets-view.tsx:334` move there; slice 11's rail projection must gain `Secrets` and drop
`adminOnly` on Integrations in favour of the capability; slice 17 absorbs the confirms D5, D20, D21
add; slice 19 owns the destructive-action policy they violate; slice 25 owns the
`/settings/account/*` vs `/account/*` prefix left short in the `target` column above.
