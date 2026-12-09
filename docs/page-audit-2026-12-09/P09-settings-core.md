# P09 — Settings core page audit

- **Date:** 2026-12-09
- **Branch:** `rewrite-v3`
- **Baseline:** `HEAD 6f3cab88b` (`fix(dev): stop syncing the linked vendor tree into the dependency builder`)
- **Scope:** `/settings`, `/settings/account`, `/settings/preferences`, `/settings/authentication`, `/settings/company`, `/settings/alerts`, `/settings/email`, `/settings/notifications`
- **Method:** four read-only `explore` workers, one per page cluster, triangulated against the contract → BFF → service → DB chain. Every line number below is from `git show HEAD:<path>`; the audited paths were clean in the working tree at sample time, while ~30 unrelated files were being edited by other managers.
- **Not done:** no edits to product code, no install/build/test run, no commit or push. This document is the only file written.

**Path abbreviations**

| Short | Path |
|---|---|
| `S/` | `apps/dashboard/src/app/(app)/settings` |
| `D/` | `apps/dashboard/src/domains` |
| `C/` | `packages/contracts/bff/modules` |
| `B/` | `apps/api/tier/bff/src/modules` |
| `I/` | `apps/api/tier/identity/src/modules` |
| `P/` | `packages/nest/schema/src/global` |

## Executive summary

The eight pages are **more real than the usual audit target**: profile, password, TOTP, passkeys, sessions, SSO, SCIM, MFA policy, alert rules/silences/maintenance, email recipients/test and notification preferences all reach a contract procedure or a Better Auth endpoint. No hardcoded mock dataset or `setTimeout` fake-success was found on these pages.

The problems are structural, not cosmetic:

1. **P0 — alerting is evaluated only when someone opens `/settings/alerts`.** `AlertEvaluationService.evaluate()` has exactly one caller, `AlertRulesService.overview()`, triggered by the page's GET.
2. **P0 — deleting an account cascades owned groups, projects and environment config**, while the page says only the account, sessions and API keys are removed.
3. **P0 — impersonated sessions are "read-only" only on oRPC procedures.** The account page calls Better Auth directly, so an impersonating admin can add a passkey, change the target's email, disable 2FA or mint backup codes.
4. **P0 (default-config conditional) — the organization MFA policy write has no in-service authorization check.** It relies on `accessRequired`, and `AUTHZ_MODE` defaults to `off` in code (compose sets `enforce`).
5. **`/settings/preferences` is largely a facade.** Density, motion, time mode and landing-page choice have no consumer; localStorage is the only store.
6. **The Settings information architecture is inconsistent.** Overview, tab strip and command menu each list a different set; Authentication, Email and On-call are orphaned; Log drains is in the overview but not the tabs; Alerts duplicates the inbox incident experience.

## Per-page scorecard

| Route / area | Verdict | Pri | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| `/settings` overview | **ENHANCE** | P1 | `S/page.tsx:33-124` lists 12 areas; `S/layout.tsx:11-28` has 16 tabs; only `lib/nav.ts:496-507` links Authentication. Log drains is in the overview (`S/page.tsx:97`) but absent from tabs; Build servers, Secrets providers, Webhooks, Metering are tabs but absent from the overview; Email, On-call and Authentication are in neither. | Derive overview + tabs + command menu from one `SETTINGS_AREAS` list. Add Authentication, Email, Build servers, Metering, outbound Webhooks. Remove the false "same order as the overview" claim (`S/layout.tsx:30-32`). Gate areas by capability instead of advertising pages that 403. |
| `/settings/account` shell | **ENHANCE** | **P0** | `S/account/page.tsx:17-30` renders all interactive panels with no impersonation check. `access/_components/person-actions.tsx:403` promises "read only"; read-only is enforced only in `packages/effect/orpc/src/request-context.ts:89-104`, while the panels call Better Auth directly (`D/settings/hooks.ts:121,143,199,213,383,391`). | Render a read-only banner and disable credential/data controls when `session.session.impersonatedBy` is set; add "Stop impersonating". Add a Better Auth `before` hook that refuses credential endpoints for impersonated sessions. |
| Account → Profile | **ENHANCE** | P1 | `S/account/_components/profile-panel.tsx:103` promises two emails, `:121` changes email with no password/passkey, `:177-181` shows "Not verified" with no resend. | Require current password or passkey before email change; add "Resend verification"; hide email controls when mail transport is absent; reset mutation errors on reopen. |
| Account → Sign-in security / step-up | **ENHANCE** | P1 | `security-panel.tsx:27-39`; `S/_components/step-up-notice.tsx:26-41` trusts `critical` without checking `expiresAt`, and offers no verify action when the read failed; `D/settings/hooks.ts:234` verifies with `signIn.passkey()` (a full sign-in, not a bound assertion). | Compute expiry locally and refetch when the window closes; add a retry action for the null state; use a dedicated step-up assertion endpoint; de-duplicate the two notices (Security + Data). |
| Account → Password | **KEEP/ENHANCE** | P2 | `password-sheet.tsx:38-48,62-76` → `D/settings/hooks.ts:137-149` → `/change-password`; no SSO/passwordless branch. | Add "Set password" for accounts with no credential account; reset mutation error when the sheet opens. |
| Account → Two-factor | **REBUILD** | P1 | `two-factor-panel.tsx:232-250` calls `turnOff`/`generateBackupCodes`; `D/settings/hooks.ts:381-397` sends `{}`. `packages/auth/src/server/plugins/securityPlugins.ts:127-134` does not set `allowPasswordless`; installed Better Auth 1.7.30 requires `password` for both endpoints (`packages/auth/node_modules/better-auth/dist/plugins/two-factor/index.mjs:85,259`). Error is rendered behind the sheet (`two-factor-panel.tsx:128-132`). | Add password/re-auth to disable and regenerate; render errors inside the dialog; add a QR code and download/copy-all for backup codes; distinguish "no credential account" from failure. |
| Account → Passkeys | **ENHANCE** | P1 | `passkeys-panel.tsx:51,184,188`; add/remove call Better Auth with session only (`D/settings/hooks.ts:194-220`); last passkey warning permits removal; `pickArray` coerces unexpected shapes to `[]` (`hooks.ts:161-169`). | Require step-up/password for add/remove; block removing the last sign-in-capable credential; add rename and last-used; surface unreadable lists as errors, not "No passkeys yet". |
| Account → Sessions | **ENHANCE** | P1 | `sessions-panel.tsx:34-37` ignores `useSession.isPending` when identifying "this device"; `:138` sends `target.token`; `D/settings/hooks.ts:244-262` casts the full list **including tokens** to JS, while `C/auth.ts:29-37` deliberately omits tokens. | Add a self-scoped BFF `revokeSession({ id })`; never return tokens; wait for the session before marking the current row; add revoke-all, last-active and impersonation flags; clear the query cache on sign-out. |
| Account → Your data / Delete | **REBUILD** | **P0** | `data-panel.tsx:42-50,55,97`; export schema is profile + sessions + API-key metadata only (`C/settings.ts:92-99`; `I/user/repositories/user.repository.ts:214-255`). Delete copy says account/sessions/API keys only, but `P/project/group.ts:35-37`, `deployment.ts:79-81`, `environment.ts:201-203,335-337` cascade on `ownerId`/`createdBy`. Only guard is "last usable super admin" (`I/user/services/user.service.ts:250-289`). | Export passkeys, 2FA status, roles/grants, group/project membership, notification prefs, push devices, audit. Preflight owned resources and require transfer or explicit refusal before delete; state the real consequences in the dialog. |
| `/settings/preferences` | **REBUILD** | P1 | `S/preferences/page.tsx:73-75` promises looks/format/landing; `D/preferences/provider.tsx:43-46` sets `data-density`/`data-motion` but no `[data-density]`/`[data-motion]` rule exists in `apps/dashboard` or `packages/ui`. Timestamps always use `formatUtc` (`packages/ui/src/dashboard/data/time.tsx:62-75`); numbers always `en-US` (`packages/ui/src/dashboard/lib/format.ts:14-20`); landing page has no reader (only the preferences page itself). | Either wire every control (theme, density, motion, formatters via context, post-sign-in landing) or delete the inert ones. Add a server-side preference table if cross-device behavior is intended; current storage is localStorage only. |
| `/settings/authentication` | **REBUILD / restructure** | P1 | `S/authentication/page.tsx:204-205` describes only SSO+SCIM but MFA policy is panel #1 at `:235`; page is absent from tabs (`S/layout.tsx:11-28`) and overview (`S/page.tsx:33-124`). MFA update has no in-service authorization/audit (`I/api-key/security-policy.service.ts:100-145`; controller only `accessRequired` at `security-policy.controller.ts:33-46`). SSO issues below. | Split into **Security** (MFA policy, break-glass, session policy) and **SSO & provisioning**; add both to the navigation; enforce authorization inside the MFA service; add audit + step-up; add the SSO fixes listed in the page detail and Top 10. |
| `/settings/company` | **ENHANCE** | P2 | `company/page.tsx:31-39` shows 7 of 48 catalog keys (`D/tree/catalog.ts:86-498`), default env only (`:61`), no lock/override state (root has no ancestors, so `ProvenanceChip` can only say "Set here"/"Not set"); link at `:83` omits `?tab=settings`. | Either make the root group editable here or make this a complete defaults/override/lock report with an environment lens. Fix the deep link to `/groups/<path>?tab=settings`. |
| `/settings/alerts` | **REBUILD / split** | **P0** | Page claims "incidents from the last 30 days" (`alerts/page.tsx:118-119`) then puts rules/silences/maintenance above the table (`:177-179`); incident list and sheet (`:189-396`, `_components/incident-sheet.tsx:108-603`) duplicate `/inbox/incidents` (`inbox/incidents/page.tsx:42-164`, `[incidentId]/page.tsx:53-120`). **Evaluation runs only from this page's read:** `B/alerts/services/alert-rules.service.ts:252-258`; `evaluate()` has no other caller in `apps/api`/`packages`. | Add a scheduler/worker for evaluation; split into operational Incidents (link to inbox) and configuration Rules/Silences/Maintenance; remove the duplicated incident table/sheet/model helpers. See the page detail and Top 10 for silence/maintenance/severity fixes. |
| `/settings/email` | **ENHANCE** | P1 | `email/page.tsx:47-52` refetch overwrites unsaved edits; `:189-205` no success feedback, error is a plain span; `:219-232` real SMTP test. Page is absent from tabs (`S/layout.tsx:11-28`), overview (`S/page.tsx:33-124`) and nav (`lib/nav.ts:508-528`); no audit/rate limit in `B/email/email.module.ts:21-43` / `email-settings.service.ts:150-283`. | Surface it (tab + overview/cross-link from Integrations → Notifications); add dirty tracking and saved confirmation; audit recipient/enable changes; rate-limit and audit test sends; expose relay/auth/verification state. |
| `/settings/notifications` | **ENHANCE** | P1 | `notifications/page.tsx:85,105-163` fetches the admin-only channel list, so non-admins see "Not checked" forever; `PushPanel` is rendered here and again at `settings/integrations/notifications/page.tsx:404`. `preferences-panel.tsx:96-112` sends `eventTypes: []` when the last event is unchecked, and the contract defines empty as **all** (`C/notifications.ts:57`; `apps/api/shared/src/core/modules/notifications/preference-rules.ts:244-249`). Timezone is disabled when quiet hours are off (`:292`) but the digest hour uses it. Form remounts on each refetch (`:358-362`). | Remove the channel-count panel (link only); keep one PushPanel home; prevent zero-selection or add an explicit mute-all; make digest timezone independent; keep server data as initial seed with dirty state; use human event labels; add a "send me a test" path. |

## Page detail

### `/settings` — overview

- Purpose is clear and the copy is good. It is a launcher, and it reads only the session (`S/page.tsx:163`), so no loading/error state is required.
- IA is not trustworthy: three navigation sources disagree (overview, tabs, ⌘K). `S/layout.tsx:30-32` explicitly claims the tab order matches the overview, which is false.
- `AreaList` links remove the focus outline and only change background (`S/page.tsx:135`) — weak keyboard affordance.
- `settings/loading.tsx:4` uses `variant="form"` for a panel-list page; `settings/error.tsx:9` says "settings" while account says "account page".

### `/settings/account`

**What works:** name edit, password change, TOTP enrol/confirm, passkey add/remove, session list/revoke, export and delete all reach real endpoints. Empty/loading states are mostly present. Delete uses a typed confirmation phrase.

**What does not:**

- **Impersonation is not read-only here** (P0, above).
- **Delete consequences are understated** (P0, above).
- **2FA disable and backup-code regeneration are dead controls** because the Better Auth password requirement is not met.
- **Session tokens are exposed to JS** so the server-side "sign out device" can be done; this defeats the point under XSS.
- **Step-up UI goes stale:** `critical` is trusted without `expiresAt`, so Delete stays enabled after five minutes; a failed step-up read disables Delete with no way to verify.
- **Verify-with-passkey is a full passkey sign-in**, not an assertion bound to the current session; it can switch accounts and mint a new session.
- **Self credential changes are largely unaudited:** `packages/auth/src/audit/request.ts:51-67` covers enable/add but not change-password, change-email, 2FA disable, backup codes, passkey delete, update-user or session revoke.
- Cache keys are global and survive sign-out (`D/settings/hooks.ts` keys; `components/providers.tsx:97`; `components/shell/rail.tsx:64-67`), so a fast re-login can briefly show the previous user's data.
- Export is not "everything": no passkeys, 2FA, roles/grants, memberships, owned resources, notification preferences or audit.
- **No account-recovery surface:** there is no forgot/reset-password route under `apps/dashboard/src/app` and no recovery-email or break-glass path; a user who loses both password and passkey depends on an administrator.

### `/settings/preferences`

- The page is honest that storage is per-browser (`S/preferences/page.tsx:73-75`), but it still promises effects that do not exist.
- `applyPreferences` sets `data-density`/`data-motion` (`D/preferences/provider.tsx:43-46`); a repo-wide grep finds no selector consuming either attribute.
- `timeMode`, `timeZone` and `locale` only affect `previewFormats`; app timestamps and numbers are hardcoded (`time.tsx:62-75`, `format.ts:14-20`).
- `landing` has no consumer; sign-in always uses `next` or `/` (`app/signin/page.tsx:21-24`).
- Theme lives only in the header toggle, not here, despite the page describing "how the console looks".
- Shortcut data has a duplicate `g l` mapping for Templates and Logs (`D/preferences/shortcuts.ts`; `lib/nav.ts:97,132`), and the hidden `g _` binding is undocumented.
- No `storage` listener, so cross-tab sync is only true within one tab; side effects run inside a `setState` updater (`provider.tsx:67-79`).
- No server contract or table exists for UI preferences, so no cross-device, export or import.

### `/settings/authentication`

- **IA:** the page is "MFA policy + SSO + SCIM". The title/description mention only SSO/SCIM; MFA policy is first. It is not in Settings tabs or the overview, only the command palette.
- **MFA policy:**
  - Read requires `SecuritySettings.can('read')` (`I/api-key/security-policy.controller.ts:22-31`).
  - Write is guarded only by `accessRequired(SecuritySettings.can('manage'))`; the service performs no permission check and no audit (`I/api-key/security-policy.service.ts:100-145`).
  - In `AUTHZ_MODE=off` or `shadow`, a denied decision is not enforced (`packages/nest/effect/src/access/decision.ts:68-75`; only `enforce` throws), and the code default is `off` (`apps/api/shared/src/core/authz/access-policy.ts:219-230`). Compose sets `enforce` (`infra/docker/compose/.../docker-compose.config.services.yml:85`), `.env.example:79` leaves it commented. **P0 in the default configuration.**
  - `projects` are unvalidated free strings; `mfaRequired` computed by the session resolver is never read by the dashboard.
  - No audit, no step-up, no confirmation when disabling.
  - An unread policy silently falls back to defaults and Save stays enabled (`S/authentication/_components/mfa-policy-panel.tsx:50-58,150-157`), so a failed read plus one toggle can overwrite a stricter policy.
- **SSO:**
  - provider list/create/update/delete and discovery probe are real and audited (`I/sso/sso.service.ts:277-445`).
  - `restartRequired` is permanently true because `markSsoProvidersLoaded` has no callers (`I/sso/sso.service.ts:41`); the banner is noise.
  - `defaultRole` is free text and may be `superAdmin` (`S/authentication/page.tsx:503-517`; `I/sso/sso.service.ts:534-563`), with JIT provisioning default true (`C/identity-sso.ts:78`).
  - De-provisioning does not demote: a removed mapping returns null and the mapper omits `role` (`packages/auth/src/server/sso/mapping.ts:86-98`; `provider.ts:141-151`), contradicting the module comment that a removed group is a demotion.
  - `emailVerified` is forced true (`mapping.ts:156-161,185`), and email domains have no ownership proof (save-time uniqueness only, enabled rows only; `I/sso/sso.service.ts:507-526`).
  - A malformed `emailDomains` value passes contract validation (`C/identity-sso.ts:74`) but throws at boot in `assertSsoProvider` (`packages/auth/src/server/sso/provider.ts:91-101`), potentially taking down all sign-in.
  - `scopes`/`userInfoUrl` have no form controls; the callback URI and SCIM base URL are not shown anywhere.
  - Delete/revoke failures are swallowed by `ConfirmDialog` (`packages/ui/src/dashboard/overlay/confirm-dialog.tsx:118-125`).
- **SCIM:** list/mint/revoke are real and audited, but the panel has no loading/error/denied/empty state (`S/authentication/page.tsx:632-681`); `lastUsedAt` is rendered as the word "used".

### `/settings/company`

- Read-only by design and defensible, but incomplete: 7 of 48 setting keys, default environment only, no lock/override state, no environment lens.
- `ProvenanceChip` can never show an inherited value here because the root has no ancestors (`settings.ts:42-45`; `provenance-chip.tsx:41-55`), yet the page's premise is inheritance.
- "Edit on its group page" goes to the Contents tab because `?tab=settings` is missing (`company/page.tsx:83`); the group view supports it (`group-view.tsx:293-294`).
- The tree store is a module singleton that is not reset on sign-out (`D/tree/store.ts:26-31`; `components/shell/rail.tsx:64-67`), so the previous user's company can flash.

### `/settings/alerts`

- **This is two products on one page:** incident response and alert configuration. The incident table/sheet duplicates `/inbox/incidents`; the sheet is 603 lines and re-implements the incident detail page.
- **P0:** the only evaluation trigger is the page's own GET. No scheduler, worker or outbox calls `evaluate()`; if nobody opens Settings, no rule fires. A GET also mutates (evaluation/match writes), and any operator can trigger it.
- **Rules:** CRUD is real and audited, but the editor asks for raw project/service/node UUIDs and a free-text signal key; a blank threshold silently becomes presence-only; delete failures are invisible.
- **Silences:** creation seeds `now` from `overview.generatedAt`, so a page left open can create an already-expired window; no max duration; write requires platform `admin`/`superAdmin` + `settings:manage`, so an on-call operator cannot silence without full admin.
- **Maintenance:** same raw-ID inputs; recurring `00:00–00:00` means all day with no warning; expired one-offs render "Scheduled" forever.
- **Severity:** a rule's severity is passed directly to dispatch and can lower a platform critical alert to `info`, despite the dispatcher contract saying a rule may raise, never lower.
- **Snapshots:** `alertRulesOverviewSchema` has no `notChecked`/`denied`; partial platform snapshots are invisible.

### `/settings/email`

- Real read/update/test on `emailContract` (`C/email.ts:75-97`); SMTP is env-only and read-only by design.
- Orphaned: no tab, overview row or command entry. The Integrations notification page does not link here and omits email channels.
- No success feedback on save; a refetch overwrites unsaved edits; error is a plain `<span>` with no `role="alert"`.
- Test send is unthrottled and unaudited; recipient/enable changes are unaudited, so alert routing can be silently redirected.
- `findChannel` accepts the first channel named "Email alerts" **or** any platform-scoped email channel (`B/email/services/email-settings.service.ts:62-73`), so the page can edit the wrong channel.
- `misconfigured` is displayed as "Missing"; plaintext STARTTLS is shown without a danger state.

### `/settings/notifications`

- Personal preferences and push are real and self-scoped; preference updates are audited.
- **Unchecking the last event means "all events"** (`eventTypes: []`), the opposite of user intent.
- Quiet hours timezone is disabled unless quiet hours are on, but the digest hour is interpreted in that zone; default is UTC.
- Queued digests are delivered without re-reading preferences (`apps/api/shared/src/core/modules/notifications/digest.service.ts:163-179`), so disabling email does not cancel queued mail.
- The channel-count panel calls an admin-only endpoint (`push:stats`); non-admins get a permanent "Not checked" panel while the meta says "0 channels".
- `PushPanel` appears on both this page and `/settings/integrations/notifications`; the device status column is always "Active" because only active rows are returned; "Turn on" stays enabled when browser permission is denied.
- Push and email notification links target `/dashboard/...` paths that do not exist in the dashboard (only `/api` is rewritten in `apps/dashboard/next.config.ts:118-125`); the push test URL is `/dashboard/settings/notifications` (`I/push/controllers/push.controller.ts:130`).
- Sign-out neither clears the query cache nor unsubscribes the browser push device.

## Remove / merge / split

| Action | Surface | Why | Target |
|---|---|---|---|
| **Remove** | Incident table + `IncidentSheet` + duplicated model helpers under `/settings/alerts` (`alerts/page.tsx:189-396`; `_components/incident-sheet.tsx:108-603`) | Duplicates `/inbox/incidents` and `[incidentId]`; two places to fix every ack/note/resolve bug | Keep `/inbox/incidents` as operational home; alerts page links to it |
| **Split** | `/settings/alerts` into **Incidents** (operational) and **Alert rules / Silences / Maintenance** (configuration) | Two different jobs, different audiences, different write permissions | Incident list → inbox; configuration stays under Settings |
| **Merge** | `/settings/authentication` MFA policy + SSO + SCIM into **Security** and **SSO & provisioning** | Page mixes personal/org security policy with IdP config; absent from navigation | Two tabs/areas, both in overview + tabs + ⌘K |
| **Merge** | `/settings/email` into Settings navigation and cross-link from Integrations → Notifications | Orphaned page; the channel manager does not link to it | Add tab + overview row, or fold into Integrations → Notifications as an "Email transport" section |
| **Merge or remove** | `/settings/preferences` | Half the controls do nothing; per-browser prefs beside account/device prefs is confusing | If implemented: keep under Account as "Appearance & formats". If not: remove inert controls and keep shortcuts/theme |
| **Remove** | Platform channel-count panel on `/settings/notifications` (`notifications/page.tsx:105-163`) | Admin-only endpoint shown to everyone; duplicates Integrations | Link-only row or remove |
| **Deduplicate** | `PushPanel` (notifications + integrations/notifications) | Same component on two pages | One home: personal devices on Notifications, channel admin on Integrations |
| **Fold** | `/settings/company` | Partial duplicate of the root group's Settings tab | Root group settings with an "effective defaults" summary, or a complete read-only report here |
| **Consolidate** | `Secrets` + `Secrets providers` tabs; `/settings/webhooks` + `/settings/integrations/webhooks`; `Notifications` tab + `Integrations → Notifications` | Two tab rows for the same job; no cross-links; different permissions | One entry per job, with nested tabs only where the job truly has sub-views |

## Top 10 issues

1. **P0 — Alerting only runs when the settings page is read.**
   `AlertEvaluationService.evaluate()` is defined at `B/alerts/services/alert-evaluation.service.ts:83` and called only from `AlertRulesService.overview()` at `B/alerts/services/alert-rules.service.ts:252-258`; a repo-wide grep finds no scheduler/worker. Dead nodes and SLO burns never page unless an operator opens `/settings/alerts`. Fix: scheduled evaluation/outbox, and make the GET read-only.

2. **P0 — Account deletion cascades owned groups, projects and environment config.**
   `groups.ownerId`, `projects.ownerId`, `serviceEnvironments.createdBy`, `environmentVariables.createdBy` and template creators all use `onDelete: 'cascade'` (`P/project/group.ts:35-37`, `deployment.ts:79-81`, `environment.ts:201-203,335-337,486-488`). The page says only the account/sessions/API keys are removed (`S/account/_components/data-panel.tsx:55,97`), and identity only checks the last super admin (`I/user/services/user.service.ts:250-289`). Fix: preflight owned resources, require transfer/refusal, state real consequences.

3. **P0 — Impersonated sessions can write credentials.**
   `actorFromContext` downgrades impersonated sessions to `viewer`, but only for oRPC procedures (`packages/effect/orpc/src/request-context.ts:89-104`). The account page calls Better Auth directly for email change, passkey add/remove, 2FA disable/backup codes and session revoke (`D/settings/hooks.ts:121,143,199,213,383,391`). An impersonating admin can persist access to the target account. Fix: auth-layer refusal for credential endpoints on impersonated sessions plus a read-only UI banner.

4. **P0 (default-config) — MFA policy write is guarded only by a mode-dependent access gate.**
   `SecurityPolicyService.updateMfaPolicy` performs no permission check (`I/api-key/security-policy.service.ts:100-145`); the controller only uses `accessRequired` (`security-policy.controller.ts:33-46`). `AUTHZ_MODE` defaults to `off` in code (`apps/api/shared/src/core/authz/access-policy.ts:219-230`) and is only `enforce` in the compose profile. In `off`/`shadow`, denied decisions do not throw (`packages/nest/effect/src/access/decision.ts:68-75`), so any signed-in user can rewrite the org MFA policy. Fix: call `roleHasPermission` inside the service, add audit + step-up, and require `enforce` in production config.

5. **P1 — 2FA disable and backup-code regeneration are broken.**
   `twoFactor.disable({})` and `generateBackupCodes({})` (`D/settings/hooks.ts:381-397`) omit the password Better Auth 1.7.30 requires unless `allowPasswordless` is set, which `useTwoFactor` does not do (`packages/auth/src/server/plugins/securityPlugins.ts:127-134`; installed package `two-factor/index.mjs:85,259`). The error renders behind the modal, so the dialog just spins. Fix: collect password/re-auth, surface the error in the dialog.

6. **P1 — Session tokens are returned to JavaScript, and session data survives sign-out.**
   `useSessions` casts `listSessions()` to rows including `token` (`D/settings/hooks.ts:244-262`), and the panel posts the token back (`sessions-panel.tsx:138`). This contradicts the BFF contract that hides tokens (`C/auth.ts:29-37`) and turns XSS into theft of every session. Cache keys are global and not cleared on sign-out (`components/shell/rail.tsx:64-67`; `providers.tsx:93-105`). Fix: self-scoped revoke-by-id procedure; clear the cache at sign-out.

7. **P1 — `/settings/preferences` is mostly inert.**
   Density/motion have no CSS consumer (`D/preferences/provider.tsx:43-46`), time mode/zone/locale affect only the preview (`time.tsx:62-75`, `format.ts:14-20`), landing has no reader, and storage is localStorage only. Users are told the console will change and it does not. Fix: implement or remove; add a server contract if cross-device is intended.

8. **P1 — Notification preference semantics invert user intent.**
   Empty `eventTypes` means "every event" (`C/notifications.ts:57`; `preference-rules.ts:244-249`), but unchecking the last event submits `[]` (`preferences-panel.tsx:96-112`). Quiet-hours timezone is disabled when quiet hours are off (`:292`) yet the digest hour uses it; queued digests ignore later preference changes (`digest.service.ts:163-179`). Fix: explicit "mute all" or minimum-one validation; separate digest timezone; re-evaluate queued digests.

9. **P1 — Settings IA is inconsistent and duplicates surfaces.**
   Overview 12 areas vs 16 tabs; Authentication, Email and On-call absent from both; Log drains in overview but not tabs; Build servers/Secrets providers/Webhooks/Metering in tabs but not overview; Authentication only in ⌘K (`lib/nav.ts:496-507`). Notifications and push appear twice; webhooks twice; secrets in two tabs. The layout comment claims overview order parity (`S/layout.tsx:30-32`). Fix: one `SETTINGS_AREAS` source for all three navigations; remove duplicate surfaces.

10. **P1 — SSO can mass-grant admin and never demotes.**
    `defaultRole` is free text and accepts `superAdmin` (`S/authentication/page.tsx:503-517`; `I/sso/sso.service.ts:534-563`), JIT provisioning defaults true (`C/identity-sso.ts:78`). Removing a mapping returns null and leaves the stored role (`packages/auth/src/server/sso/mapping.ts:86-98`; `provider.ts:141-151`). `emailVerified` is forced true (`mapping.ts:156-161,185`) and domains are not ownership-proven. A malformed domain crashes the auth runtime at boot (`provider.ts:91-101`). Fix: role ceiling + explicit admin confirmation, demotion on mapping removal, verified domains, save-time domain validation, real boot state instead of always-true `restartRequired`.

**Runners-up:** email settings orphaned + unaudited/unthrottled test send; silence/maintenance unbounded and admin-only; alert severity downgrade; account export incomplete; self credential changes unaudited.

## Backend / contract gaps

### Account & identity
- `settingAccountSchema` lacks `hasPassword`, credential kinds (password/passkey/SSO), `twoFactorEnabled`, passkey count, `mailConfigured`, `emailChangeAvailable`, `lastLogin`, `impersonatedBy` / `readOnly` (`C/settings.ts:63-70`). The UI invents 2FA state from the session.
- Export omits passkeys, 2FA status, roles/grants, memberships, owned resources, notification preferences, push devices and audit (`C/settings.ts:92-99`).
- No self-session revoke-by-id procedure; no passkey rename/last-used; no 2FA backup-code view/count; no self activity/login history; no email-verification resend; no bound step-up assertion endpoint.
- No password-reset / account-recovery procedure or dashboard route; recovery is administrator-only.
- Delete has no ownership preflight/transfer token (`packages/contracts/identity/modules/user/self-delete.ts:18-25`).
- Auth audit map omits change-password, change-email, 2FA disable, backup codes, passkey delete, update-user and session revoke (`packages/auth/src/audit/request.ts:51-67`).
- `authz`/`group_grants` subject IDs have no FK (`P/identity/authz.ts:102`; `P/project/group.ts:111`), leaving orphan grants after deletion.
- `session.cookieCache.maxAge: 60` (`packages/auth/src/server/auth.ts:456-462`) contradicts "signed out at once".

### Settings / preferences
- No server contract or table for UI preferences; localStorage only. No export/import, no cross-device.
- Company/root settings: two writers with different validation (`groups.save` vs `groups.settings.patch`), no shared concurrency; ancestor locks not enforced on `save`; client and server resolvers disagree on list/map `merge`.

### Alerts / notifications / email
- No scheduler/worker for alert evaluation; `alertRulesOverviewSchema` has no `notChecked`/`denied`; no signal/alert-code catalogue; no rule preview/test; no group-scoped rules/silences/maintenance; no max duration or step-up.
- Severity can be lowered by a rule, contrary to the dispatcher contract.
- Notification event schema lacks label/description (`C/notifications.ts:40-47`); no self-scoped "which channels include me", personal delivery history or personal email test.
- Daily digest hour is coupled to `quietHoursTimezone`; due-digest query has no claim/`SKIP LOCKED`, so replicas can double-send.
- Push test URL and event links use `/dashboard/...`; `toDashboardRoute` drops query strings/subpaths.
- Personal `user-email:` channels have no user FK and outlive account deletion; push endpoint conflict rebinds ownership; `getPublicKey` creates VAPID keys on a read.
- Email contract lacks relay/auth/verification state and delivery log; `findChannel` is ambiguous; no audit/rate limit on test/update.
- SSO: no domain verification, no role ceiling, no deprovision demotion, no boot-state introspection, audit detail only `{ providerId }`; SSO/SCIM/MFA tables are global, not organization-scoped.

## Unverified items

- Whether `authClient.signIn.passkey()` ends at `/passkey/verify-authentication` (the only path the step-up sink records) or at `/sign-in/passkey`; the package is not in the checkout. If the latter, step-up verification may be entirely unwired.
- Whether `signIn.passkey()` can select a credential for a different account and switch sessions.
- Whether `listSessions()` actually returns `token` at runtime (the type is a cast, but revocation depends on it).
- Exact runtime error messages for `twoFactor.disable({})` / `generateBackupCodes({})`; inferred from the installed Better Auth 1.7.30 schema.
- Whether CSRF is enforced for BFF oRPC POSTs: `bootstrap.ts:44-92` sets CORS headers but does not reject a disallowed Origin; reliance is on Better Auth origin checks, SameSite cookies and JSON preflight.
- Whether production migrations preserve the `onDelete: 'cascade'` FKs shown in the Drizzle schema.
- Whether an external ingress/Traefik layer redirects `/dashboard/*`; the dashboard Next app only rewrites `/api`.
- Whether `AUTHZ_MODE` is `enforce` in every non-compose deployment; compose sets it, `.env.example` comments it out, code defaults to `off`.
- Whether production role rows grant `settings:manage` to a custom operator role; only the declaration was read.
- Whether multiple identity replicas run in practice (digest duplicate-send race).
- Whether `/inbox` or `/settings/alerts` is intended as the canonical incident experience; no doc/redirect says which.
- Whether `mailConfigured`/SMTP is present in real deployments, which changes whether email change and verification are usable.
- Working-tree state may change under concurrent edits; audited paths were clean at sample time, and every claim above is from HEAD.

## What should work differently (product view)

- **One settings map**, capability-gated, shared by overview, tabs and ⌘K; no orphan routes.
- **Security split from SSO**, both discoverable; MFA policy shows who is affected, requires confirmation and step-up, and is audited.
- **Preferences either real or gone**: theme, density, formats and landing must apply to the app, or the controls should not be shown.
- **Account page tells the truth**: real credential state, real delete consequences, session revoke by id, resend verification, export everything, read-only under impersonation.
- **Notifications**: per-event toggles with human labels, explicit mute-all, independent digest timezone, quiet hours applied (or clearly scoped), one push-device home, test send.
- **Alerts**: evaluation independent of page views; operational incidents in the inbox; configuration scoped and permissioned; bounded silences/maintenance; rule preview and channel validation.
- **Email**: a discoverable transport page that shows auth/relay/verification state, saves with feedback, and audits tests.
- **Company**: effective defaults with inheritance, locks and overrides, or no page at all.

## Audit provenance

- Worker P09-A: `/settings` + `/settings/account` (pages, 7 components, settings/auth BFF + identity user/step-up, Better Auth client).
- Worker P09-B: `/settings/authentication` + `/settings/company` (identity SSO/SCIM/MFA policy, project group tree/settings).
- Worker P09-C: `/settings/alerts` + `/settings/email` (alerts/inbox/email BFF, shared notifications core).
- Worker P09-D: `/settings/notifications` + `/settings/preferences` + cross-page consistency.
- Manager spot-checks: `evaluate()` caller graph, alert silence gate, severity handoff, Better Auth 2FA password schema, account delete cascades, impersonation downgrade scope, session-token exposure, empty `eventTypes` semantics, density/motion consumers, overview/tabs membership, SourceGate usage.
