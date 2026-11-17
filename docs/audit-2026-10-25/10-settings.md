# 10 — Settings

Scope: `apps/web/src/app/dashboard/settings/**` (hub, account, node, roles, users,
secrets, maintenance — approvals/audit excluded, slice 09), `components/account/**`,
and `SidebarUserMenu` only where it links into settings.

## Scorecard

| Dimension | Score | One line |
|---|---|---|
| Hierarchy | 3 | The hub is a real index and each page has one job, but the index omits two areas and the account page is a ten-card scroll with no sections. |
| Consistency | 2 | Three different "am I an admin" gates, a page with its own container/padding, raw palette colours, and two different table empty states. |
| Density | 3 | Users packs five row actions and three filters into one table; roles gives a permission count instead of the data. |
| States | 3 | Per-card `QueryError`/`ResourceError` and honest "not configured" copy are good; secrets has no empty state and users swaps the real PPR header for a skeleton. |
| Access | 2 | Tables are clipped, not scrollable, on mobile; three text colours fail AA; form hints are not associated with their inputs. |
| Copy | 2 | "Your email … cannot be changed here" sits above a card that changes it; enforced retention is labelled "Not enforced yet". |

## What already works

- Confirmation quality on the genuinely irreversible acts is high: delete-account
  requires the typed phrase `delete my account` and states the passkey step-up
  (`danger-zone-card.tsx:29,92-126`); rotate/retire both explain blast radius in
  the dialog (`secrets-view.tsx:333-353`).
- Every card owns its own failure: `QueryError` refuses to render `—` as if the
  API had answered "nothing" (`_components/query-error.tsx:12-38`), and the
  account cards distinguish "empty" from "not loaded" (`security-cards.tsx:742-747`).
- Server catalogue, not a browser copy, drives role labels and explanations
  (`users-view.tsx:278-291`, `roles-view.tsx:55-69`).
- The roles editor states its own guardrail ("may only rank below yours … the
  server refuses the rest") and enforces name/label/rank before submitting
  (`role-dialog.tsx:92-95,111-115`).
- Node settings actively avoid pretending: writes say "file only, applies on
  restart" and the DB URL is masked in the read view (`node-config-card.tsx:73-77,191-202`).
- Permission-denied is rendered as an explanation, not a blank page
  (`secrets-view.tsx:93-104`, `node-view.tsx:27-38`).

## Findings

| ID | Sev | Area | Evidence | Problem | Impact | Fix | Effort |
|---|---|---|---|---|---|---|---|
| F1 | **S1** | Users search/pagination | `users-view.tsx:99-107,183-198,586-590` | Search and both filters run over the 20 users already loaded; the query never receives `search`/role/status. Only `offset` changes. | Searching for a real user who is not on page 1 returns "No users match your filters." The operator concludes the account does not exist and may re-invite or escalate. Elderly data misread, no hint that the search is page-local. | Pass search/filters to `useAdminListUsers` (server-side), or label the box "Filter this page" and move it inside the table header. Keep `search` out of the badge copy until it is global. | M |
| F2 | **S2** | Account / password | `settings/account/page.tsx:51-107`; `account/layout.tsx:7-10` | The page composes profile, email, 2FA, passkeys, sessions, API keys, export, delete — and no password change. The route metadata still advertises "Your profile, password and preferences". | An operator who must rotate a compromised password has no UI path; the only alternatives are "forgot password" from the sign-in screen or an admin-set temporary password (`users-view.tsx:525-541`). The advertised task is unreachable. | Add a Password card (`authClient.changePassword`, current + new + confirm) beside Email address; drop "password" from the metadata only if the feature is deliberately deferred. | S |
| F3 | **S2** | Maintenance / retention | `maintenance-view.tsx:242-246,328-333,384-388`; `_utils/maintenance.ts:26-37`; `_utils/maintenance.test.ts:33-40` | `ENFORCED_RETENTION_FIELDS` says `maxSuccessfulDeployments`, `keepArtifacts`, `autoCleanup` **are** enforced, and `retentionRows()` returns `enforced: true` for them — but the table prints the constant `NOT_ENFORCED_LABEL` in every "State" cell and the card description says no cleanup job reads these values. | The page tells operators that enforced retention is inert. Someone who wants to bound disk usage is told the setting does nothing, so they neither set it nor trust it. Exactly the "presented as working / presented as broken" error the page intends to avoid, inverted. | Render `row.enforced ? <Badge>Enforced</Badge> : <Badge>{NOT_ENFORCED_LABEL}</Badge>` per row (the data is already there), and rewrite the two descriptions to name only `cleanupSchedule` as unenforced. | S |
| F4 | **S2** | Roles / delete | `roles-view.tsx:187-198` | Custom-role deletion is a bare trash icon beside Edit, no dialog, no typed confirmation, no undo, no "N users hold this role". | One mis-click permanently removes a role other accounts may still reference. Every other destructive act in this slice (user removal, account deletion, secret retirement) is confirmed; this one is not, so the inconsistency actively trains the operator to trust a button that should not be trusted. | Reuse the `RemoveUserDialog` pattern: confirm dialog naming the role, listing `users.filter(u => u.role === role.name).length` holders (or "nobody holds it"), destructive confirm. Disable delete while any user holds it, or require reassignment. | S |
| F5 | **S2** | Roles / matrix readability | `roles-view.tsx:114-119,170-174`; `lib/access/role-matrix.ts:33-48` (no consumers outside its test) | Permissions are shown as `"12 granted"`. There is no way to see *which* twelve — built-in roles have no detail dialog at all (Actions reads "re-seeded from code"), and custom roles require entering Edit to inspect, where the checkboxes are also the only representation. `roleMatrixRows()` builds exactly the missing view and is dead code. | An operator auditing "who can rotate secrets / who can impersonate" cannot answer from this page without opening an editor, and cannot answer at all for built-ins. The page's own subtitle promises "what each platform role can do". | Add a row-expand or a read-only dialog fed by `roleMatrixRows(roles)`: grouped permission keys with their `PERMISSIONS` descriptions, one column per role or one list per role. Keep Edit for writing only. | M |
| F6 | **S2** | Node / apply & restart | `node-config-card.tsx:73-77`; `node-view.tsx:56-60`; `use-node-config-form.ts:83-85` | Save writes the file and toasts "applies on the next service restart", but there is no restart action, no "pending restart" state, and nothing compares the running config with the persisted one. The page says "restart the service to apply" as if a control existed. | After a successful save the operator cannot tell whether the node is running the new values. The only feedback is a toast that disappears; the next step (SSH + `docker restart`) is undocumented on the page. Changes can sit unapplied indefinitely while the UI shows them as saved configuration. | Add a "Pending restart" badge when persisted ≠ running (the mesh SSE state already exposes the local node), plus a documented next step. If an API restart exists, wire it behind a confirm; if not, say explicitly "restart from the host" with the exact command. | M |
| F7 | **S2** | Node / secret handling | `node-config-form.tsx:169-184` vs `node-config-card.tsx:191-202` | Read mode masks the database URL behind a reveal toggle; edit mode renders the same value in a plain `Input` (no `type="password"`, no reveal control). | The single most sensitive field on the page is hidden until you press Edit, then displayed in cleartext for anyone looking at the screen — shoulder-surfing, screen share, recording. The masking in read mode implies a protection that editing removes. | Keep `type="password"` in the form with the same eye toggle (and `autoComplete="off"`, already set), or seed the field empty with a "leave blank to keep current" placeholder. | S |
| F8 | **S2** | Account / 2FA enrolment | `security-cards.tsx:1052-1081` | Enrolment shows only the raw `otpauth://` URI in a `<code>` block with Copy. No QR code, no per-app hint, no "can't scan?" separation. | Every mainstream authenticator expects a QR. Copying a long URI into a phone by hand is error-prone, and a mistyped secret fails at the confirmation step with no diagnosis — the flow looks broken. This is the one card that gates the rest of the security posture. | Render the URI as a QR (the URI is already local; `qrcode` is not needed if the UI package already has a QR atom — otherwise keep the URI but split into "Scan" / "Can't scan? copy this" with the confirmation code next to it). | M |
| F9 | **S2** | Account / 2FA disable | `security-cards.tsx:985-1010`; `domains/account/hooks.ts:329-338` | "Turn off" calls `twoFactor.disable({})` on one click: no confirm dialog, no password/step-up, no statement that backup codes stop working, no re-auth. | Removing the second factor on an account that controls production is a one-finger action sitting next to "New backup codes". A mis-click (or a borrowed unlocked laptop) silently downgrades the account; the card's own text says a second factor matters here. | Confirm dialog: what is lost (codes void, TOTP required for next sign-in is removed), require password or passkey, then disable. Mirror the danger-zone friction without the typed phrase. | S |
| F10 | **S2** | Permission gating / custom roles | `settings/roles/_components/role-dialog.tsx:84`; `lib/access/permissions.ts:18-21`; `packages/auth/src/authz/builder.ts:390-391`; `lib/access/platform-role.rules.ts:24-26` | Custom roles are created with `scope: 'platform'` and listed by the same catalogue the users page assigns from, but the web resolves capabilities with `capabilitiesOfRole(session.user.role)`, a static map keyed by built-in role names. A custom role name is not a `PlatformRole`, so `usePlatformRoleValue()` returns `null` and `useCapabilities()` returns `[]`. | Create a custom role, assign it, and that account sees no settings tabs, no `useCan`-gated buttons, and (via `isAdmin`) no admin rail entries — while the API may well grant the permissions. The feature's only payoff, in the UI, is invisibility. **[runtime]** confirm with a custom-role sign-in. | Resolve UI capabilities from the server's capability set for the session (or from the role catalogue row for the session role), not from the static system-role map. At minimum, warn in the role dialog that custom roles are not yet honoured by the console. | M |
| F11 | **S2** | Mobile / tables | `security-cards.tsx:245,403,625`; `users-view.tsx:366`; `roles-view.tsx:132`; `secrets-view.tsx:249` vs `maintenance-view.tsx:357-358` | Tables sit in `overflow-hidden rounded-lg border` — content is clipped with no scroll container. Actions (the last column) are cut off first. Only the maintenance retention table uses `overflow-x-auto`. | On a phone or narrow split view the operator cannot reach Revoke / Edit / Remove at all; the row simply stops at the viewport edge. This is unreachable-control territory on the device operators actually carry. **[runtime]** verify at 390 px. | Replace `overflow-hidden` with `overflow-x-auto` on every table wrapper (keep the border/radius on the inner table or add `min-w-[…]`). Prefer the maintenance pattern, which is already correct in the same slice. | S |
| F12 | **S2** | Users / role change | `users-view.tsx:119-130,406-419` | The role `Select` commits on change, immediately, with no confirm, no "was → will be" step and no undo. The current user's row is silently `disabled` (no tooltip on the trigger; the error only appears if a change is attempted elsewhere). | Role is the most consequential attribute on the row and the only one edited without a dialog. An accidental scroll on a trackpad changes someone's platform access; there is no batch/confirm step to catch it, while banning (less consequential per click) does get a dialog. | Confirm dialog for role changes: "Change X from viewer to admin?" with the role description. Add `title`/`aria-describedby` ("You cannot change your own role") on the disabled trigger. | S |
| F13 | **S2** | Hub / index | `settings-view.tsx:75-111`; `_components/settings-nav.tsx:35-72`; `components/dashboard/navigation.ts:363-370` | The hub — documented as "if you do not know where something is, start here" — lists Account, Users, Integrations, Node, Maintenance. It omits **Secrets** (present in the tab strip) and **Roles** (present only in the rail). | Two settings areas are unreachable from the page that claims to index them; an operator who lands on Settings and scans the cards never learns roles/secrets exist. Three surfaces disagree about the same section. | Add Secrets and Roles cards to the hub, gated on `platform.secret:read` / `role:read`, and make `SettingsNav` and the hub read one shared list so the three surfaces cannot drift again. | S |
| F14 | **S3** | Users / remove failure | `users-view.tsx:165-178` | `confirmRemove` catches everything and only reacts when the message contains a 64-hex action hash. Any other failure (network, 500, validation, target already gone) is swallowed: dialog closes, no toast, no error state. | The admin believes the removal succeeded. The row may still be there after a refetch, or not, with no explanation — and a partial failure on a destructive action must be loud. | Always `toast.error`; treat the approval path as an additional branch (`if (actionHash) … else toast.error(message)`). Do not close the dialog until a result is known. | S |
| F15 | **S3** | Account / email copy | `profile-form.tsx:211-223`; `change-email-card.tsx:28-88` | The profile card shows a disabled email input with "Your email is your sign-in identity and cannot be changed here", and the very next card lets you change it. The change card never shows the *current* address, so the operator cannot see what they are moving away from. | Contradictory instructions on adjacent cards; the user trusts the first one and stops looking for the feature that exists. The change card also makes a typo harder to spot without the current value for comparison. | In the profile card, say "Change it under Email address below" and link the card; in the change card, print "Current: x@y" above the input. | S |
| F16 | **S3** | Users / layout & states | `users-view.tsx:200,214-238` vs `dashboard/layout.tsx:93`; `node-view.tsx:41` | The users view wraps itself in `container mx-auto max-w-350 … py-8` inside a shell that already applies `mx-auto max-w-screen-2xl px-4 py-7 xl:px-6`, gaining ~32 px of extra top padding and a different max width. It also renders its own full-page gray skeleton header, replacing the real PPR frame, and the skeleton has no `PageHeader` text. | The page visibly jumps and sits on a different grid from every other settings page; on first load the shell paints "Users & access" and then swaps it for bars, which is the state-vocabulary violation the PPR frame exists to prevent. | Drop the container/padding (inherit the shell) and use `PageSkeleton`/`TableSkeleton` for the body only, keeping `PageHeader` mounted. Also replace the one-off `surfaceCardClass` (`bg-card/40 backdrop-blur-xl`, line 200) with the plain `Card`. | S |
| F17 | **S3** | Colour / contrast | `step-up-card.tsx:85,90`; `node/_components/database-test-card.tsx:93-120`; `users-view.tsx:463-466` | Raw palette steps where the design system has status tokens: `text-emerald-600` (≈3.8:1 on white), `text-amber-600` (≈3.2:1), `bg-green-600` + white (≈3.3:1), and a literal green/red border+fill pair. The repo convention is `StatusBadge`/`statusToneClasses` reading `--status-*`. | Two of the three fail AA for normal text, and the same state ("verified/active/connected") renders in three different greens across one slice — the exact drift `status.tsx:41-47` documents as forbidden. | Use `StatusBadge` for the 2FA/step-up state, the Active badge, and the DB test result; use `statusToneClasses` only for dots. Fixes contrast and vocabulary in the same edit. | S |
| F18 | **S3** | Account / tables misstate identity | `security-cards.tsx:396-400,415-451,646-666` | "Devices with access" has no "this device" marker, so every row looks equally safe to revoke — including the one you are using. Separately, API keys show an `active` badge from `k.enabled` even when `expiresAt` is in the past, producing "active" and "expired" on the same row. | Revoking your own session signs you out mid-task with no warning; an expired-but-enabled key reads as usable in the one table operators scan before rotating credentials. **[runtime]** confirm the self-revoke sign-out. | Mark the current session (`session.id` is already in `useSession()`) with a "This device" badge and disable its revoke, mirroring the users page's "You" badge. Derive the API-key state as one value: expired → revoked → disabled → active. | S |

## Systemic issues

**One "admin", three gates.** `useIsPlatformAdmin()` (role string), `useCan('settings:manage')`
(capability), and `useCan('platform.secret:read')` decide the same population
three ways: hub cards use the first (`settings-view.tsx:54`), the tab strip uses
the second (`_components/settings-nav.tsx:33`), node/maintenance pages use the
first again (`node-view.tsx:25`, `maintenance-view.tsx:418`), and the rail uses a
fourth bool passed in as `adminOnly` (`navigation.ts:358,367`). For built-in roles
they agree today by coincidence; for a custom role (F10) they all answer "no"
while the API answers "yes". Fix: one `useSettingsAreas()` returning
`{ key, title, route, visible, reason }[]`, consumed by hub, tab strip and rail.

**Tables are copied, not shared.** Six tables in this slice repeat
`<Table>` under `overflow-hidden rounded-lg border`, three repeat the same
skeleton, and only maintenance scrolls. The state/empty/error vocabulary exists
(`PageStates`, `EmptyState`, `TableSkeleton`); this slice uses ad-hoc variants.
One `DataTable` shell (scroll container + empty + error + skeleton) would fix F11,
half of F16, and the missing empty state in secrets (`secrets-view.tsx:180-183`)
in one place.

**Destructive actions are inconsistent by area, not by risk.** Account deletion is
typed-phrase + step-up; user removal is a dialog; **role deletion and 2FA disable
are one click**; API-key revoke and session revoke are also one click with no
"this cannot be undone". The friction does not track consequence. Fix: one
`ConfirmDestructive` component with required inputs (none / reason / typed phrase)
and use it for every irreversible act in settings.

**Nodes and "apply" diverge.** Every node field writes to a file, the page says
"applies on restart" in three places (`node-view.tsx:46,58`, `node-config-card.tsx:76`),
and no surface shows running vs persisted. Either add a pending-restart state or
stop presenting file writes as the end of the interaction.

**Masking is a read-mode property only.** DB URL is masked in the summary and
cleartext in the editor (F7); secrets inventory never shows values at all
(correct) while the test card accepts a password-typed URL and then prints the
server error verbatim (`database-test-card.tsx:118`) — which can echo connection
details. Decide one rule: no secret value in any input that is not
`type="password"` with an explicit reveal.

## Quick wins

1. `maintenance-view.tsx:384-388` — use `row.enforced` instead of the constant
   label; two enforced rows are currently advertised as broken (F3, one line).
2. `roles-view.tsx:187-198` — wrap delete in the existing
   `RemoveUserDialog`-style confirm (F4, ~20 lines).
3. `profile-form.tsx:219-222` + `change-email-card.tsx:67-79` — correct the
   "cannot be changed here" copy, show the current address (F15).
4. `security-cards.tsx:245,403,625`, `users-view.tsx:366`, `roles-view.tsx:132`,
   `secrets-view.tsx:249` — `overflow-hidden` → `overflow-x-auto` (F11).
5. `step-up-card.tsx:85,90`, `database-test-card.tsx:93-120`,
   `users-view.tsx:465` — swap palette steps for `StatusBadge`/tokens (F17).

## Open questions

- Is the deployment retention sweep (`ENFORCED_RETENTION_FIELDS`) actually live?
  If yes, the copy and badges are stale; if no, the util and its test are the
  stale part. One of the two must be deleted — keeping both is how F3 happened.
- Should custom roles be assignable before the console can render their
  capabilities (F10)? If not, the users/invite pickers should list system roles
  only, with the role dialog explaining the restriction.
- Node config edits an identity (`nodeId`) that peers key on. Is changing it an
  operator action at all, or should it be read-only after first boot with a
  dedicated "re-identify" flow?
- "Maintenance" currently offers no maintenance action (no prune, no restart, no
  schedule). Is that a deliberate scope cut, or should the page be renamed
  "Storage & retention" until operations exist?
