# P10 — Settings: integrations, deliveries, infrastructure

**Baseline:** `rewrite-v3`, audit start `HEAD = 6f3cab88b`; re-checked at `eabe7d719`. `git diff --name-only 6f3cab88b..HEAD` returns **0 files** for the dashboard routes/domains, BFF modules and contracts in this audit; the only runtime/shared changes in that range are `setup/setup-claim.ts` and `observability/observability.controller.ts`, neither cited here. All line numbers below are from HEAD blobs and remain valid at `eabe7d719`. The working tree was dirty from concurrent workstreams (20 modified files at assembly time), but **none** in scope.
**Scope:** 15 routes under `apps/dashboard/src/app/(app)/settings`: `integrations`, `integrations/apps/[id]`, `integrations/deliveries`, `integrations/github/{callback,install-callback}`, `integrations/notifications`, `integrations/webhooks`, `log-drains`, `build-servers`, `registries`, `secrets`, `secrets/providers`, `node`, `status-page`, `webhooks`; plus their pages/components, `domains/{integrations,webhooks,log-drains,build-servers,registries,secrets-providers,console-node,status-page,settings}`, the `packages/contracts/bff` modules, the BFF modules, and the runtime/fleet/identity chains behind them.
**Method:** page → domain hook → `packages/contracts/bff` → BFF controller/service → service tier → schema/DB, read at HEAD. A control counts as real only when a server handler exists and enforces its own permission. Mocks, in-memory stores, toast-only handlers, fake success, dropped response fields and dead controls are findings.
**Not audited:** `/settings/notifications`, `/settings/alerts`, `/settings/account`, `/settings/preferences` (owned by other slices); they are read only where they duplicate or cross-link.
**No product code was edited by this audit.**

## 1. Per-page verdicts

| Route | Verdict | Priority | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| `/settings/integrations` | **ENHANCE** | P1 | `apps/dashboard/src/app/(app)/settings/integrations/page.tsx:106-107` (reads only GitHub+GitLab; drops `giteaAccounts`), `:228-236` (installation cell on token rows), `:489-524` (delete dialog); `apps/api/tier/bff/src/modules/integrations/services/git-providers.service.ts:57-79` (no Bitbucket aggregate) | Special-case token rows (“token — no installation”), surface 403/401 as denied instead of “not checked”, add credential Test + “used by N services”, type-to-confirm delete with impact, and wire or remove Gitea/Bitbucket. |
| `/settings/integrations/apps/[id]` | **ENHANCE** | P1 | `.../apps/[id]/page.tsx:29-33` (finds the entity in the whole list), `:44-84` (unreachable not-found branch; 200 soft-empty); `domains/integrations/components/integration-overview.tsx:341-342,410-413` (ignores check `reason` and repo error) | Add a real `gitProviders.get(id)` returning 404, stop reading the list, render check/repo `reason` + retry, add Edit/Delete/Check again/Install actions and a back link. |
| `/settings/integrations/github/callback` | **ENHANCE** | **P0** | `.../github/callback/page.tsx:23-32`; `apps/api/tier/fleet/src/modules/providers/code/github/controllers/github-account.controller.ts:352,398,411-421` (state generated, never stored/checked); `apps/api/tier/bff/src/modules/integrations/services/git-providers.service.ts:323-330` (forwards both, validates neither) | Persist a signed single-use `state` at manifest start and validate/consume it at finish; handle GitHub `error` params; allow retry while the code is unexchanged; preserve the full callback URL through sign-in; restrict `redirectUrl` to the web origin. |
| `/settings/integrations/github/install-callback` | **ENHANCE** | P1 | `.../install-callback/page.tsx:20-29` (trusts `installation_id`+`appName`); `github-account.controller.ts:458-471`; `packages/nest/schema/src/global/fleet/github-provider.ts:34-54` (no unique name) | Carry a nonce/state through `setup_url`, verify the installation belongs to the app via `getInstallation`, match by app id/slug, handle the three `setup_action` values (install/update/request), link success to the app detail. |
| `/settings/integrations/deliveries` | **ENHANCE** | P1 | `.../deliveries/page.tsx:42-48` (client-side status filter over loaded pages); `domains/integrations/hooks.ts:283-297` (only `channelId`); `notifications.service.ts:328-349` (identity ledger) | Rename “Notification delivery log”, add server-side `status`, refresh and incident/rule correlation; add replay/resend or state that it is unavailable; link to the webhook ledger. |
| `/settings/integrations/notifications` | **KEEP** | P1 | `.../notifications/page.tsx:25,404` (`PushPanel` duplicated with `/settings/notifications`); `apps/api/tier/bff/src/modules/integrations/event-catalog.ts:122-137` (`service.down/up` excluded); `.../mappers.ts:219-249` (“Every event” ignores per-event rules) | Remove `PushPanel`, fix producer metadata, make “Every event” respect rules, require/announce signing for webhook channels, add role gating, align the signature scheme with `/settings/webhooks`. |
| `/settings/integrations/webhooks` | **ENHANCE** | P1 | `.../webhooks/page.tsx:19-32` (inbound GitHub + read-only channel projection); `apps/api/tier/bff/src/modules/integrations/services/webhooks.service.ts:44-76`; `.../notifications/page.tsx:406-417` (Add dead-ends when channels unreadable) | Rename the tab “Endpoints”; keep the inbound GitHub panel; replace the outbound table with a summary + link to Notifications; add a prominent link to `/settings/webhooks`. |
| `/settings/webhooks` | **KEEP** | **P0** | `apps/api/tier/runtime/src/modules/webhooks/webhooks.rules.ts:169-183` (generate when omitted); `packages/contracts/runtime/modules/webhooks.ts:336-342` (create returns `webhookSchema` only), `:402-411` (no replay); `webhooks.service.ts:148-166`; `page.tsx:506` (points at a nonexistent “runtime secret store”) | Return the secret once at create/rotate or require the operator to supply it; add `redeliver(deliveryId)`; cursor-paginate/search the ledger; stop returning full URLs to every authenticated reader; render response bodies. |
| `/settings/log-drains` | **ENHANCE** | P1 | `.../log-drains/page.tsx:208` (“deployment and service logs”); `apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts:2915-2936` (only sink call); `.../observability/repositories/runtime-logs.repository.ts:189-209` (service logs bypass); `apps/api/tier/runtime/src/modules/deployment/log-drains/log-drain.sender.ts:124-132` (no `knownSecretsOf`) | Wire runtime/service logs into the drain dispatcher (or narrow the copy), redact delivery errors against the drain’s own secret/headers, add a header-clear path, retention + cursor pagination, the existing `status` filter, and a real 403 state. |
| `/settings/build-servers` | **ENHANCE** | P1 | `apps/api/tier/runtime/src/modules/build-servers/build-server.store.ts:32-39` (singleton under a plural route); `build-server.service.ts:76,97` (`registryConfigured` = env var only); `build-server.probe.ts:22` (15 s) vs `apps/dashboard/src/lib/api-proxy.ts:10` (10 s) | Rename to “Build server” (or implement the list), preflight the push credential and link `/settings/registries`, give probe/status its own budget or cache, render `test.error`, add audit + `updatedBy`, hide writes for non-operators. |
| `/settings/registries` | **ENHANCE** | P1 | `.../registries/_components/registry-sheet.tsx:93-137` (no `isActive` control); `.../registries/page.tsx:44-58,174-195` (every failure labelled “Unauthorized”); `apps/api/tier/fleet/src/modules/providers/registry/services/registries.service.ts:374-385` (unguarded delete) | Add an Enabled switch, render `detail`/`status`, add `hasPassword`, reference-guard deletion (which services pull from the host), add provenance/audit, stale-read banner, and longer-lived browse/test calls. |
| `/settings/secrets` | **ENHANCE** | P1 | `.../secrets/page.tsx:1` (re-export); `.../settings/secrets/_components/{secret-panel.tsx,retire-model.ts}` (dead duplicates, nothing imports them); `apps/dashboard/src/domains/settings/secret-screens/retire-model.ts:43` (points at `reseal-secrets`, live tree has no CLI) | Delete the duplicated components/spec, add a real reseal action or runbook link, write audit entries for rotate/retire, show stale-read and `legacy`/`plaintext` counts, link to Secrets providers/Fleet. |
| `/settings/secrets/providers` | **ENHANCE** | P1 | `apps/api/tier/bff/src/modules/secrets-providers/controllers/secrets-providers.controller.ts:100-120` and runtime `:95-118` (`keys`/`status` require only `requireAuth`); `.../provider-card.tsx:147` (`test.data ?? status`, `test.error` never rendered); `domains/secrets-providers/reference-picker.tsx` (unused) | Require an operator/platform role for `keys`/`status`, wire the reference picker into Variables/Build or delete it, render test errors, split the 756-line card per provider, add audit, use the saved mount in references. |
| `/settings/node` | **ENHANCE** | P1 | `apps/api/shared/src/core/modules/mesh/controllers/mesh.controller.ts:153-194` (persists only nodeId/strategy/meshUrls/databaseUrl), `:309-321` (region/zone/roles/modes hardcoded null); `packages/nest/schema/src/local/node-config.ts:79-80` (plaintext DB URL); `mesh.controller.ts:199-207` (arbitrary Postgres connect) | Make region/zone/version/roles/modes read-only “reported by the node” or persist them; remove the false save toast/CLI `applied`; encrypt the DB URL at rest; require a test/confirmation + step-up for URL changes; link the node badge to Fleet. |
| `/settings/status-page` | **ENHANCE** (public data path: **REBUILD**) | **P0** | `apps/api/tier/bff/src/modules/status-page/services/status-page.service.ts:185-196,239-246` (all open incidents, global count); `.../inbox/repositories/incident.repository.ts:145-166` (date-only filter); `.../status-page/_components/publishing-panel.tsx:158-192` (fire-and-forget); `.../repositories/status-page.repository.ts:177-186` (slug collision → 404) | Scope incidents to the published tree/owner and org; build **one** projection over the same data for preview and public; validate settings + reserve slugs server-side; await publish, show pending/error, invalidate the 5 s public cache; SSR the public page if indexability is intended; add publish audit. |

**Summary:** 2 KEEP, 13 ENHANCE (one with a REBUILD data path), 0 REMOVE. Three P0 items (status-page leak, webhook secret lifecycle, GitHub manifest CSRF), twelve P1, no P2/P3-only pages.

## 2. What is actually live

| Capability | Live? | Where it ends |
|---|---|---|
| Git providers list/check, GitHub app create/update/delete, token create, GitLab create/delete, manifest create | **Yes** | `integrations.*` → `IntegrationsController`/`GitProvidersService` → fleet `github`/`gitlab`/`gitea` provider controllers → `github_apps`/`gitlab_apps`/`gitea_apps` (encrypted secret columns). |
| GitHub App install callback / install-callback | **Yes, weakly bound** | Fleet validates the id is numeric but not that it belongs to the named app; `setInstallationByName` updates every row with that name (`github-apps.repository.ts:146-157`). |
| Integration delivery log | **Yes** | Identity `notification_deliveries` via `integrations.deliveries`; it is the **notification** ledger, not webhook deliveries. |
| Notification channels (email/Slack/Discord/Teams/webhook/push) create/test/toggle/delete | **Yes** | `integrations.channels.*` → identity `push.channels.*` → `notification_channels`, sealed targets; tests send real messages. |
| Personal push devices | **Yes** | `PushPanel` on both `/settings/notifications` and `/settings/integrations/notifications` (duplicate mount). |
| Platform webhook subscriptions + delivery ledger + test + rotate | **Yes** | `webhooks.*` → BFF pass-through → runtime `webhooks` → `webhook_subscriptions`/`webhook_deliveries`/`webhook_delivery_attempts`; SSRF guard and sealed HMAC are real. |
| Webhook replay/redeliver | **No** | No procedure or handler; dead-letter is terminal. |
| Log drains create/update/toggle/test/delete + delivery ledger | **Yes, deployment logs only** | `logDrains.*` → runtime `deployment/log-drains`; dispatcher consumes `DeploymentRepository.insertLog` only. |
| Log-drain service/runtime log forwarding | **No** | `RuntimeLogsRepository.insertLogs` never calls the sink; UI and contract claim service logs. |
| Build server get/update/test/status + remote Docker builds | **Yes, singleton** | `buildServers.*` → runtime `build-servers` → `app_config`; selector feeds Dockerfile/static/generated builders. No list/CRUD. |
| Registries CRUD/test/browse + embedded registry | **Yes** | `registries.*` → BFF → fleet `registry` → `registries` (encrypted password); real `/v2/` probe; “Use this image” navigates to the service wizard. |
| Platform secret inventory/rotate/retire (fingerprints only) | **Yes** | `settings.secrets*` → fleet `secret-inventory` → node agent; step-up + `platform.secret` (superAdmin only). Values never returned. |
| External secret providers (Vault, Infisical) connect/test/rotate/delete/key preview + deploy-time resolution | **Yes** | `secretsProviders.*` → runtime `secrets-providers` → `app_config`; reference guard blocks delete when services use it; resolver substitutes at deploy. |
| Console node config/web/agent/instances | **Partially** | Mesh/config/database URL and managed-web restart are real; region/zone/version/roles/routing/consistency are accepted, toasted as saved, and never stored. |
| Status page publish/unpublish + public page + synthetic checks | **Yes, with scoping defects** | Publish is a root-group `groups.apply`; public read composes project tables + all open incidents + fleet checks; checks are real 5-min probes with samples. |
| Status-page publish audit / slug reservation / cache invalidation | **No** | Generic `group.apply` audit; no unique index; 5 s stale public cache. |

## 3. Per-page detail

### 3.1 `/settings/integrations` — ENHANCE, P1

Wiring: `page.tsx:74` → `domains/integrations/hooks.ts:36-41` → `packages/contracts/bff/modules/integrations.ts:883-889` → `bff/.../integrations/controllers/git-providers.controller.ts:23-31` → `git-providers.service.ts:43-80` → fleet `github`/`gitlab`/`gitea` list → DB. Check: `components/github-installation.tsx:31` → contract `:891-900` → fleet `listRepos` (`github-account.controller.ts:603-708`) → GitHub `GET /installation/repositories`.

- **Token rows are structurally wrong.** Every row renders `<InstallationCell>` (`page.tsx:228-236`), but a token has no installation; `githubAppCheck` calls `listRepos` (`git-providers.service.ts:94-98`), which skips PAT registration (`github-account.controller.ts:45-47`) and returns `installed:false`/empty (`:646-657`). The capability then asserts “the token reached no repository” (`domains/integrations/capabilities.ts:84-96`) though `useGithubRepos` is disabled for tokens (`integration-overview.tsx:342`). False “Not installed”, false “0 repositories”, no browse.
- **Provider coverage drifts.** Gitea is returned by the BFF and dropped by the page (`git-providers.service.ts:72` vs `page.tsx:106-107`); Bitbucket has a full BFF module (`bff.module.ts:190`), contract (`integrations.ts:1119-1194`) and controller, but no dashboard hook/page and `gitProviders` never populates `bitbucketAccounts` (`:67-79`). Source connections know only GitHub/GitLab (`domains/source/model.ts:51,91-108`).
- **Failure is laundered.** `optional()` folds every source failure, including 403, into a section (`bff/.../shared/services/screen-read.service.ts:120-207`); `failedSources` keeps only names (`integrations/mappers.ts:274-282`); the page shows a retry-only `NotChecked` (`page.tsx:272-279,425-431`). A user without operator role sees “Not checked” forever.
- **Delete is under-warned.** Dialog says “Delete GitHub app… cannot be undone” (`page.tsx:494-504`), but fleet only deletes the local row (`github-account.controller.ts:263-274`), cascading repo configs and webhook history (`github-provider.ts:64-66,234-236`) while services keep `providerAppId` (`create-service-sheet.tsx:139-143`) and runtime loses the credential (`github-credentials.service.ts:132-160`). No usage count, no `confirmPhrase` (supported at `confirm-dialog.tsx:50-51`).
- **Role mismatch.** Manifest start allows operators (`github-account.controller.ts:321`), finish requires admin (`:416`); the page shows “Create GitHub app” unconditionally (`page.tsx:138-144`), so an operator completes GitHub’s step then gets 403 and loses the one-time code.
- **No credential test.** Create/update insert directly (`github-account.controller.ts:196-224,491-519`; GitLab `gitlab-account.controller.ts:141-168`); `selfCheck` probes only public reachability (`:278-311`).
- **Search bug:** `(account.isActive ? 'active' : 'inactive').includes(needle)` makes “active” match inactive rows (`page.tsx:117-124`).
- UX: loading/empty/partial handled; whole-list `ReadError` is effectively dead; search is URL state; no pagination. Mobile/keyboard not runtime-verified.

### 3.2 `/settings/integrations/apps/[id]` — ENHANCE, P1

Wiring: list-only; `page.tsx:29-33` finds the entity in the full list; `:44-65` checks `isNotFound` on a query that never returns 404; `:67-84` renders a 200 empty state. Check/repos: `integration-overview.tsx:341-342` → contract `:891-912` → fleet `listRepos`; no per-id read exists in the router (`integrations.ts:1306-1331`).

- **Soft 404.** Unknown/deleted ids render “Nothing at this address” with HTTP 200; the `Missing` branch is unreachable.
- **Partial failure looks like deletion.** The page never reads `notChecked`; a fleet 403/timeout leaves empty arrays, so the detail page says the integration does not exist.
- **Check/repo errors are swallowed.** `useGithubAppCheck` can return `checked:false` + `reason` (`integrations.ts:144-163`), but the overview never reads `reason`, `check.isError` or repo `message` (`integration-overview.tsx:359-366,410-413,462-468`); a repo failure renders “No repository was listed” with no retry (`:117-122`).
- **Two GitHub round trips** per page: the auto-check and `useGithubRepos` both call fleet `listRepos` (`git-providers.service.ts:94-98,143-180`); the first fetches all repos to keep a 10-row sample (`:125-129`).
- **`updatedAt` is fabricated** for every repo: fleet overwrites with `new Date()` (`github-account.controller.ts:698`) and the shared mapper drops GitHub’s `updated_at` (`apps/api/shared/src/core/modules/git/github/services/github.service.ts:341-363`), while the overview sorts and displays it (`integration-overview.tsx:105-107,160`).
- **Permissions/events are asserted, not read.** `events` is “granted” from `active && installed` (`capabilities.ts:167-181`); the manifest requests `checks:'read'`/`statuses:'read'` (`github-account.controller.ts:388-396`), so “Report build status” is actually unavailable for platform-created apps, yet shown “not verified” (`capabilities.ts:183-190`). `getInstallation` returns `permissions`/`events` (`github.service.ts:659-697`) and is never called.
- **False delivery claim.** “Every event GitHub sent and what the platform did” (`integration-overview.tsx:430-438`) links to the notification-channel ledger; no inbound GitHub delivery log is stored (`bff/.../webhooks.service.ts:18-22`).
- **No actions**: no Edit/Delete/Check again/Install; success returns to the list only. Two `<h1>`s (layout `integrations/layout.tsx:31-43` + page `:89-98`); no Integrations tab active on `/apps/[id]` (`layout.tsx:17`, `section-tabs-model.ts:30-33`).

### 3.3 `/settings/integrations/github/callback` — ENHANCE, **P0**

Wiring: `callback/page.tsx:28-32` → `hooks.ts:174-181` → contract `:995-1004` → `git-providers.controller.ts:151-160` → `git-providers.service.ts:323-337` → fleet `manifestCallback` (`github-account.controller.ts:411-447`) → `createFromManifestCode` → `github_apps`.

- **`state` is generated and never validated.** `stateToken` is created at `github-account.controller.ts:352`, embedded in the GitHub URL at `:398`, required by the contract (`integrations.ts:999-1001`) and by the page (`callback/page.tsx:29`), then ignored: fleet uses only `input.code` at `:421-423` and the BFF forwards both without validating (`git-providers.service.ts:323-330`). No stored nonce, no TTL, no comparison. A crafted `/settings/integrations/github/callback?code=<attacker manifest code>&state=x` can make an authenticated admin persist an app whose credentials the attacker controls (app injection). **The code-level omission is certain; live exploitability was not runtime-verified.**
- GitHub `error`/`error_description` params are ignored (`callback/page.tsx:23-24`); the page falls into the generic “This page opens from GitHub” warning (`:42-55`).
- A transient failure forces “start again” (`:26,65-66`), creating an orphan GitHub App on every retry.
- `redirectUrl` is accepted as any `z.url()` (`integrations.ts:990`) and used verbatim (`github-account.controller.ts:348-367`); normal UI use passes its own origin, but a direct API caller can point GitHub’s redirect at an arbitrary origin.
- Session expiry drops `?code&state` (`components/shell/auth-gate.tsx:98-101`); after sign-in the page cannot complete.
- Positive: success uses the real slug for the install link (`callback/page.tsx:72-104`, `git-providers.service.ts:334`); errors are inline, not toast-only.

### 3.4 `/settings/integrations/github/install-callback` — ENHANCE, P1

Wiring: `install-callback/page.tsx:25-29` → `hooks.ts:184-190` → contract `:1006-1020` → `git-providers.controller.ts:162-171` → `git-providers.service.ts:339-352` → fleet `github-account.controller.ts:451-487` → `setInstallationByName` (`github-apps.repository.ts:146-157`) → `github_apps.installation_id`. The installation webhook records the same id independently (`github.webhooks.controller.ts:133-162`), which self-heals missed callbacks.

- **No state/nonce and no ownership check.** The contract carries only `appName`/`installationId` (`integrations.ts:1011-1016`); the page reads no `state`; fleet checks only that the id is a positive number (`github-account.controller.ts:460-466`) and never verifies the installation belongs to the app identified by `appName`. An admin can attach an arbitrary numeric installation id.
- **Name-based matching is ambiguous.** `github_apps.name` has no unique constraint (`github-provider.ts:34-54`); manual “Add existing app” accepts any name; `setInstallationByName` updates all matches and returns one (`github-apps.repository.ts:146-157`).
- **`setup_action` is ignored** (`install-callback/page.tsx:20-21`): GitHub `request`/approval and `update` are treated as installs; a request without an installation id only shows the instruction warning.
- No retry; success copy says “Press Check on the app” but the detail page has no Check again control and the list does not link to it.
- Positive: numeric validation and inline server reason (`:53-65`); the installation webhook is a real recovery path.

### 3.5 `/settings/integrations/deliveries` — ENHANCE, P1

Wiring: `deliveries/page.tsx:35` → `hooks.ts:283-297` → contract `integrations.deliveries` `:1252-1264` → BFF `notifications.controller.ts:82-91` → `notifications.service.ts:328-349` → identity `push.channels.deliveries` → `notification_deliveries`. This is the notification ledger, not webhook deliveries.

- **Name/ledger ambiguity.** “Delivery log” sits under Integrations next to a different webhook ledger; nothing links the two. An operator debugging dead-lettered webhooks will not find them here.
- **Status filtering is client-side** over loaded pages (`page.tsx:42-48`) while the query sends only `channelId` (`hooks.ts:283-297`); counts say “of loaded”.
- **No replay and no per-attempt rows.** Identity exposes list only (`packages/contracts/identity/modules/push/channels.ts:278-285`); the ledger is one row per `(eventId, channelId)` upserted on retry (`apps/api/shared/src/core/modules/notifications/repository.ts:490-520`), so earlier HTTP attempts disappear.
- **Incident/rule context is dropped.** DB rows have `incidentId`/`ruleId` (`packages/nest/schema/src/global/platform/notifications.ts:198-230`), but the BFF mapper omits them (`bff/.../integrations/mappers.ts:142-155`) and the contract has no fields.
- No search, no refresh; `?channel=all` is sent to a `z.uuid()` query and fails (`page.tsx:26-29,156-168`); no route-level loading/error file (inherits “Loading integrations”).
- Positive: cursor pagination (“Load older attempts”), URL-persisted channel/status, two empty states (`:232-244,197-230`).

### 3.6 `/settings/integrations/notifications` — KEEP, P1

Wiring: `notifications/page.tsx:136` → `hooks.ts:213` → contract `integrations.channels` `:1203-1209` → `notifications.controller.ts:24-33` → `notifications.service.ts:111-158` → identity `push.channels.list` + `deliveries`. Create/edit/test/toggle/delete → `channel-sheet.tsx:284-341` → controller `:35-80` → `notifications.service.ts:160-326` → `NotificationChannelsService`.

- **`PushPanel` is duplicated** here (`:25,404`) and on `/settings/notifications` (`:19,103`), although it is per-caller device management (`push-panel.tsx:34`) while this page is admin channel management.
- **Event catalog lies both ways.** `service.down`/`service.up` are marked `planned` (`apps/api/shared/src/core/modules/notifications/events.registry.ts:77-94`) and excluded from `SWITCHABLE_TYPES` (`event-catalog.ts:122-137`), so channels cannot be narrowed to them — but fleet emits them on health transitions (`apps/api/tier/fleet/src/modules/service-health/services/service-health.service.ts:368-384`). Conversely `deployment.recovered`, `node.silent`, `platform.health.*` are marked/live but have no literal emitter (`event-normalization.ts:18-33`; grep found none).
- **“Every event” is false** when per-event rules mute events: `allEvents = row.eventTypes.length === 0` (`mappers.ts:219-249`) ignores `receives`/`eventRules`, and the page prints it (`notifications/page.tsx:273-279`; `model.ts:104-111`).
- **Undersigned webhook channels.** `CHANNEL_SPECS.webhook.requiredSecrets` is `[]` (`apps/api/shared/src/core/modules/notifications/channel-config.ts:92-99`), `signingSecret` is optional (`integrations.ts:531-579`), and the adapter sends no signature when absent (`apps/api/shared/src/core/modules/notifications/channels/adapters.ts:122-139`), while the UI says “Signs each payload” (`channel-sheet.tsx:436-450`). When present it signs `sha256=<ISO timestamp>.<body>`; platform webhooks sign `v1=<unix>.<eventId>.<body>` under the same `X-Deployer-Signature` header (`webhooks.signing.ts:14-32`) — incompatible verification.
- Editing a channel can rotate the signing secret with no confirmation (`channel-sheet.tsx:436-450,328-341`).
- “Test all channels” sends real messages to every configured channel (including disabled ones) in one click with no confirmation (`page.tsx:165-182,204-211`; `dispatcher.ts:781-850`); a test bypasses filters/thresholds/cooldowns and proves only adapter+target.
- **No role gating** (`notifications.controller.ts:24-91` requires auth only; identity enforces `push:stats`), and 403 is rendered as `NotChecked` (`page.tsx:141-142,344-351`); with an unreadable list, “Add channel” changes `?new=` but no sheet mounts (`:406-417`).
- Minor: changing an off-cell’s threshold implicitly enables it (`domains/notifications/matrix.ts:87-105`); concurrent matrix saves can clobber (`page.tsx:388-401`); BFF `testChannel` passes a `body` the contract ignores (`notifications.service.ts:306-318`).

### 3.7 `/settings/integrations/webhooks` — ENHANCE, P1

Wiring: inbound GitHub `page.tsx:23` → `hooks.ts:301` → contract `integrations.webhooks` `:1266-1272` → `notifications.controller.ts:93-101` → `integrations/services/webhooks.service.ts:25-79` → fleet `selfCheck`/`list`. Outbound table: `page.tsx:165-258` → same hook → identity `push.channels.list` filtered to `kind === 'webhook'` (`webhooks.service.ts:57-64`).

- **Not a duplicate feature**; the collision is naming. This route is inbound GitHub reachability + a read-only projection of alert webhook channels. `/settings/webhooks` is platform-event subscriptions with its own ledger.
- The outbound panel **duplicates** `/settings/integrations/notifications` with less data (no last attempt/test), creating a second place to drift; “Add webhook channel” and “Edit” remain links even when the channel read is denied (`:174-178,221`).
- “Add webhook channel” dead-ends when channels are unreadable: it routes to `?new=webhook`, but that page mounts the sheet only when `data !== undefined` (`notifications/page.tsx:406-417`).
- No link to `/settings/webhooks`; three navigations say “Webhooks” (`lib/nav.ts:116-120`, `settings/layout.tsx:21`, `integrations/layout.tsx:19`).
- Positive: `maskedTarget` is the only target shown (`:197-201`); inbound uses real reachability + ReadError.

### 3.8 `/settings/webhooks` — KEEP, **P0**

Wiring: `page.tsx:64` → `domains/webhooks/hooks.ts:26` → `packages/contracts/bff/modules/webhooks.ts:9-40` (re-export) → `packages/contracts/runtime/modules/webhooks.ts:328-411` → BFF `WebhooksController` `:29-122` → BFF pass-through `WebhooksService` → runtime `webhooks` → `webhook_subscriptions`/`webhook_deliveries`/`webhook_delivery_attempts`.

- **P0 — generated secrets are unrecoverable.** `resolveWebhookSecret` generates one when omitted (`webhooks.rules.ts:169-183`), but create/rotate return `webhookSchema` with only `secretConfigured` (`contracts/runtime/modules/webhooks.ts:336-342,374-384`; `webhooks.service.ts:148-166`). The create hint says “Leave empty to generate one… never returned” (`webhook-sheet.tsx:196-200`) and rotation says “update your receiver from the runtime secret store” (`page.tsx:506`) — no such store/endpoint exists. Every generated or rotated subscription is unverifiable by the receiver until someone re-edits the secret.
- **No replay/redeliver** (`:402-411`); dead-letter is terminal. Search across BFF/runtime finds none.
- **Terminal failures are retried.** Every non-2xx except redirects is retried (`webhooks.sender.ts:226-250`) and the dispatcher retries any `!delivered` up to `maxAttempts` (`webhooks.dispatcher.ts:329-357`), including 400/401/403/404 and SSRF refusals; no jitter (`webhooks.rules.ts:185-193`).
- **Full destination URLs and delivery payloads are readable by any authenticated user** (`contracts/runtime/modules/webhooks.ts:221-224`; BFF controller reads `:29-38`), and the edit sheet pre-fills the URL (`webhook-sheet.tsx:36`). Notification channel targets, by contrast, are sealed and masked.
- **Refused tests are green toasts.** `useTestWebhook` uses a success-message function for both outcomes (`hooks.ts:105-119`), and `useMutationToast` always calls `notify.success` on a resolved mutation (`apps/dashboard/src/lib/use-mutation-toast.ts:58-63`).
- Row toggle message keys off `saved.enabled` while the row toggles `active` (`page.tsx:378-383`; `hooks.ts:141-146`) — deactivating an enabled hook says “enabled”.
- Ledger: `limit` max 200, no cursor (`contracts/runtime/modules/webhooks.ts:298-302`), hook always 50 (`hooks.ts:33-54`), filters in `useState`, no search (`page.tsx:65-66,406-408`). Detail table omits `requestPayload`/`responseBody` (`:243-294`); the payload disclosure shows `payload.data` only (`:593-597`).
- `enabled` and `active` are two overlapping switches (`webhook-sheet.tsx:164-191`); the test bypasses both (`webhooks.dispatcher.ts:168-203`), while normal delivery checks both (`:113-120`).
- Positive: SSRF resolution is strong (save-time + send-time, pinned addresses, private/loopback/metadata block, same-origin-only 307/308, 2-hop cap, 16 KB response cap, timeout — `webhooks.target.ts:38-56`, `webhooks.sender.ts:124-218`); secrets sealed at rest (`webhook.ts:70-77`); redaction of credential-shaped payload keys (`webhooks.redaction.ts:13-83`).

### 3.9 `/settings/log-drains` — ENHANCE, P1

Wiring: list/create/update/toggle/test/delete/ledger → `domains/log-drains/hooks.ts:24-155` → `packages/contracts/bff/modules/log-drains.ts` (re-export of runtime) → BFF `log-drains` → runtime `deployment/log-drains/{controller,service,dispatcher,sender,repository}` → `log_drains`/`log_drain_deliveries`. Consumer: `DeploymentRepository.insertLog` (`deployment.repository.ts:2915-2936`) → sink bound in `deployment.module.ts:240-269`; dispatcher ticks in `log-drain.dispatcher.ts:137-155`.

- **Service/runtime logs never reach drains.** The only sink call is in deployment log insert; container logs go through `RuntimeLogsCollector` → `RuntimeLogsRepository.insertLogs` (`runtime-logs.repository.ts:189-209`) with no drain reference. The page says “deployment and service logs” (`page.tsx:208`) and the contract says “deployment/service log lines” — implementation does not match.
- **Delivery errors can persist secrets/URL.** `LogDrainSender` redacts response bodies without `knownSecretsOf(drain)` (`apps/api/tier/runtime/src/modules/deployment/log-drains/log-drain.sender.ts:124-132`); `redactLogLine` only removes values it is given (`log-drain.rules.ts:207-233`). The error is stored and rendered (`page.tsx:180-194`), contradicting the contract’s “never a request header, token or target URL”.
- **Custom headers can never be cleared** from the UI: blank text omits `headers` (`log-drain-sheet.tsx:95-99,123`), the service treats absent as “keep” (`log-drain.service.ts:196-204`), the repository keeps existing (`log-drain.repository.ts:176-180`). Token has a clear switch; headers do not.
- **Ledger is unbounded and unpaginated** (`contracts/runtime/modules/log-drains.ts:216-220`; `log-drain.repository.ts:252-276`); UI always asks 50 (`hooks.ts:40-47`); the newest-500 window makes an old drain say “No recent delivery” (`log-drain.repository.ts:278-298`).
- **403 is a generic read error**, “Add drain” stays enabled (`page.tsx:222-230,267-273`); access is platform-admin only (`bff/.../log-drains.controller.ts:14-18`).
- **No manual flush** — `flushNow()` exists (`log-drain.dispatcher.ts:180-191`) but no procedure/button.
- `status` is implemented but unused (`contracts/bff/modules/log-drains.ts:29`; no dashboard caller); `filterSummary(drain.filters)` without choice maps shows 8-char IDs instead of names (`page.tsx:99`; `model.ts:71-77` although `useLogDrainChoices` exists); text filter searches more than the message (`log-drain.rules.ts:143-156` vs contract “substring of the line”).
- Positive: save-time + send-time SSRF validation, embedded credentials rejected, redirects refused (`log-drain.rules.ts:96-121`; `log-drain.sender.ts:54-60,104-115`); headers/token encrypted at rest, only names returned (`log-drain.ts:66-71`; `service.ts:65-82`).

### 3.10 `/settings/build-servers` — ENHANCE, P1

Wiring: `page.tsx:29` → `domains/build-servers/hooks.ts:25` → contract `build-servers.ts:35` → BFF controller `:33` → runtime `build-server.service.ts:116` → `build-server.store.ts:62` → `app_config` key `deployment.build-server`. Save/test/status → `:46-66`; builds selected at `deployment-artifact-builder.service.ts:616-630`.

- **Singleton, plural route.** One stored document (`build-server.store.ts:32-39`; contract note `runtime/modules/build-servers.ts:16-19`). No list/create/delete; “removing” means clearing fields; the `app_config` row is never deleted.
- **No audit.** Only `app_config.updatedBy` (`build-server.store.ts:167,174`), not shown; no platform-audit action (`apps/api/tier/identity/src/modules/audit/platform-audit-events.ts:13-25`).
- **“Registry configured” is an env check, not a credential check.** `status.registryConfigured` = `DEPLOYER_REGISTRY` set (`build-server.service.ts:76,97`; `registry-config.ts:19-24`); selection passes without a credential and the push goes out anonymously (`registry-publisher.ts:158-165`).
- **Probe outlives the proxy.** 15 s probe (`build-server.probe.ts:22`) and 15 s service client vs 10 s browser proxy (`api-proxy.ts:10`); a black-holed daemon becomes a 504, not the honest “unreachable because…” the probe was built for.
- **Busy slot fails builds.** `held` is in-process (`build-server.selector.ts:91,100-102,185-194`), `fallbackPolicy:'fail'` is the default (`runtime/modules/build-servers.ts:175`), so the second concurrent build fails rather than queueing (`selector.ts:140-147,211-214`). Multi-replica runtimes each have their own limit.
- Labels only name the server in build logs (`selector.ts:178`), not scheduling, and the engine is always Docker (`remote-build-engine.ts:83-98`).
- **Failed test keeps the previous “Connected”** (`build-server-status.tsx:41-74,113-125`; page passes only `test.data`/`isPending`), and the failure toast is success-styled (`hooks.ts:56-66`). Background refetch failures are silent with `keepPreviousData` (`hooks.ts:26-43`).
- Reads are any authenticated user (`runtime ctrl:22-30,54-62`), including forcing outbound probes; the form is editable for everyone and fails only at save.
- TLS clearing is a single unconfirmed switch (`form.tsx:186-197`); no explicit empty state or “remove server”.
- Positive: writes are operator-gated on both BFF and runtime (`BFF ctrl:48`, `runtime ctrl:36`); test uses the saved document, not the form.

### 3.11 `/settings/registries` — ENHANCE, P1

Wiring: `page.tsx:68` → `hooks.ts:26` → contract `:203` → BFF `:25` → fleet `:26-36` → `registries` (password `encryptedText`). Test: real `/v2/` Basic→Bearer probe (`registry-api.client.ts:303-346`). Browse: `hooks.ts:180-245` → contract `:295-320` → fleet `:448-594`. “Use this image” pushes `/services?new=1&image=…`, consumed at `services/page.tsx:200-209,911`.

- **No enable/disable control** although the model/API support `isActive` (`registry-sheet.tsx:93-137` vs `contracts/bff/modules/registries.ts:73-75`).
- **All probe failures say “Unauthorized”** (`page.tsx:44-58,174-195`); `detail`/`status` from the contract are never rendered.
- **Probe results are component state** (`page.tsx:90-94`) and vanish on reload; no “not checked” explanation beyond the cell.
- **No audit/provenance.** `registries` has no `updatedBy`/`createdBy` (`packages/nest/schema/src/global/fleet/registries.ts:22-40`); nobody knows who replaced a token.
- **Delete is unguarded.** Fleet deletes immediately (`fleet svc:374-385`); the dialog says services will fail but does not scan references (unlike secret providers).
- **No `hasPassword`** in the row schema (`contracts/bff/modules/registries.ts:43-54`), so the sheet cannot distinguish “saved token” from “none”.
- **No default/push-target concept**; push routing is only `DEPLOYER_REGISTRY` (`registry-config.ts:19-24`), and the integration capability says “Receive built images” for any probe-ok credential even on another host (`capabilities.ts:243-289`).
- **Browse/tag scans exceed the proxy**: up to 25 tags at concurrency 5 (`hooks.ts:206`; fleet `:160-217`) and catalog search over 2,000 names (`registry-api.client.ts:20-22,418-489`) vs 10 s headers.
- Stale refetch failure is silent (`page.tsx:254-262`) unlike the embedded panel’s “last successful read” alert; 403 is a generic outage message; client-only search/sort.
- **Architecture inversion:** the page imports its detail panel from `domains/integrations` (`page.tsx:23,349`; `integration-overview.tsx:599-664`), which imports back into `domains/registries`.

### 3.12 `/settings/secrets` — ENHANCE, P1

Wiring: `page.tsx:1` re-exports `domains/settings/secret-screens/secrets-page`; inventory → `hooks.ts:512` → contract `settings.ts:497` → BFF `secrets.controller.ts:22` → fleet `secret-inventory.controller.ts:18` → node agent. Rotate/retire → `:515,524` → fleet `:42-66` → node door, with `PlatformSecretResource.can(...)` and passkey step-up (`step-up.gateway.ts:59-101`). Only `superAdmin` holds `platform.secret` (`packages/auth/src/authz/definition.ts:415-420,463-483`).

- **The 1-line route is a workaround, and two full copies of the components are dead.** `apps/dashboard/src/app/(app)/settings/secrets/_components/{secret-panel.tsx,retire-model.ts,retire-model.spec.ts}` duplicate the `domains/settings/secret-screens` copies byte-for-byte and are imported by nothing (grep confirms); the live spec tests dead code.
- **Retire recovery points at a removed command.** `retire-model.ts:43` says run `reseal-secrets --to-current --apply`; the live BFF has no `cli/` directory (only `archive/.../reseal-secrets.command.ts`), and `resealEncryptedColumns` exists only as a library (`packages/nest/schema/src/codecs/reseal.ts:181`). A blocked generation cannot be unblocked from the product.
- **No audit for rotate/retire** (`secret-inventory.controller.ts:42-66`; audit action list has no secret actions), the most sensitive action in Settings.
- **Stale inventory shown as current**: `keepPreviousData` + `inventoryFailed = (isError && !data) || notChecked` (`hooks.ts:512-517`; `secrets-page.tsx:59-61`), no stale banner.
- **Blocked-retire dialog has no retry** (`secrets-page.tsx:168-197`); `legacy`/`plaintext` counts are computed but ignored (`retire-model.ts:26-30`); `currentFingerprint` is dead data.
- Retire buttons come only from node reports (`mappers.ts:266-274`), so a fully unreachable fleet shows no control even if earlier generations are known; success toast joins node UUIDs (`hooks.ts:544-548`).
- Positive: values are never returned; denied handling is correct via `SourceGate` (better than registries/log-drains); confirmations for rotate/retire; step-up notice.

### 3.13 `/settings/secrets/providers` — ENHANCE, P1

Wiring: `page.tsx:27` → `hooks.ts:29` → contract `secrets-providers.ts:52` → BFF `:39` → runtime `secrets-provider.service.ts:196` → `app_config`. Save/rotate/test/status/keys/delete → `:49-122`. Deploy-time resolution: `secret-environment.ts:127-193` (fails the deploy naming the env var; never substitutes `''`).

- **Any authenticated account can list provider key names and force credential use.** `keys` and `status` use only `requireAuth()` in both BFF and runtime (`BFF ctrl:100-120`; `runtime ctrl:95-118`), while writes are operator-gated. `keys` decrypts the stored credential and lists key names at an arbitrary path (server-side path validation is only a 1,024-char max; the UI’s `..` check is not enforced).
- **`status` is literally `test`** (`runtime svc:371-377`), so every page open fires two live probes with `staleTime:0` and focus refetch; runtime allows 45 s, BFF 120 s, browser proxy 10 s → intermittent “Couldn’t read the connection status”.
- **Test/save/rotate invalidate the whole namespace** (`hooks.ts:27,62,72,82,99`), so one test click triggers the test + two status probes.
- **Failed tests keep the previous health** (`provider-card.tsx:147`: `test.data ?? status`; `test.error` never rendered) and the failure toast is success-styled (`hooks.ts:76-84`).
- **The reference picker is orphaned.** `reference-picker.tsx:39` is imported nowhere, yet the page says references are used by Variables/Build (`page.tsx:38`); the only way to create one is to type the grammar.
- **No audit**; only `app_config.updatedBy` (`secrets-provider.store.ts:174,183`), shown on the card.
- **Two providers, one 756-line card**: Vault (token/AppRole) and Infisical (universal-auth/service token) only (`runtime contract:36`); adding a third means editing enum, store union, card and the page’s two fixed hooks.
- **Can save a config the runtime rejects**: clearing the only Vault token passes client validation (`model.ts:167-174`), rejected only server-side; inconsistent with Infisical’s client-side clear path.
- **Reference examples use the unsaved draft mount** (`card:584-588,687-697`), so a copied reference can fail after a mount change.
- Positive: delete is reference-guarded with up to three dependants named (`reference-index.ts:81-177`), sealed at rest, values never returned, confirmations present.

### 3.14 `/settings/node` — ENHANCE, P1

Wiring: `useNode()` → `hooks.ts:411-415` → contract `settings.ts:409-416` → BFF `node.controller.ts:22-31` → `node.service.ts:75-118` → fleet platform/mesh. Save → `hooks.ts:484-493` → contract `:418-428` → `node.service.ts:188-241` → fleet `mesh.updateNodeConfig` → shared `MeshController.updateNodeConfig` (`mesh.controller.ts:144-197`) → local SQLite `node_config`. DB test → `mesh.controller.ts:199-260` (direct `pg` client).

- **Most of the bootstrap form silently does not persist.** The form sends region/zone/version/roles/routing/consistency (`config-panel.tsx:86-94`; `config-model.ts:65-80`) and the BFF forwards all (`node.service.ts:212-238`), but `upsert` writes only nodeId/strategy/meshUrls/databaseUrl/tokens (`mesh.controller.ts:153-172`) and returns hardcoded `region:null, zone:null, roles:null, routingMode:null, consistencyMode:null` (`:174-194,309-321`); the local schema has no such columns (`packages/nest/schema/src/local/node-config.ts:29-187`).
- **The success toast and CLI both lie.** “Configuration saved. Restart the service from the host to apply it” (`domains/settings/hooks.ts:484-491`); `ConfigService.set` reports `applied: true` for the same discarded keys (`bff/.../config/services/config.service.ts:265-335`).
- **The database URL is plaintext in local SQLite** (`node-config.ts:79-80`; `NodeConfigRepository.upsert` `packages/node-state/src/nodes/node-config.repository.ts:153-164,209-223`) although the HTTP response masks it (`settings/mappers.ts:171-188,206-220`).
- **The DB test accepts arbitrary connection strings** (`mesh.controller.ts:199-207`) with `Mesh.can('operate')` but no step-up/platform role; it can connect to internal hosts. Saving an untested URL has no confirmation and can break the platform on restart.
- Fresh nodes can hit a typed 409 because `getNodeConfig` falls back to a random `crypto.randomUUID()` (`mesh.controller.ts:123-125,309-321`) while writes scope against `mesh.getLocalNode` (`node.service.ts:52-73,200-207`).
- **No link to the Fleet node** although `useConsoleNode` computes one (`console-node/hooks.ts:60-63`); `page.tsx:97-100` renders only a badge.
- Validation is client-only and thin (`config-panel.tsx:53-70`); no node restart/apply action.
- Positive: per-source `isForbidden` → `SourceGate` gives a real denied state (`settings/read-outcome.ts:20-53`; `source-gate.tsx:31-49`); node-scoped writes return typed 409 (`node-scope.ts:47-58`); web/instance actions are confirmed and audited (`platform-audit.mapper.ts:700-741`).

### 3.15 `/settings/status-page` — ENHANCE (public data path REBUILD), **P0**

Wiring: publish → `publishing-panel.tsx:128-192` → `domains/tree/store.ts:356-387` → `groups.save(toApply(...))` (`:280-313`) → project `groupApplyContract` → `GroupRepository.apply` (`group.repository.ts:1110-1460`) → `group_settings`. Public read → `status/[slug]/page.tsx:283-291` → contract `status-page.ts:137-149` → BFF `status-page.controller.ts:29-38` → `status-page.service.ts:142-258` → BFF-local project repository + `IncidentService.list` + fleet public checks.

- **P0 — public incidents are not scoped to the page, its services, owner or organization.** `compose` calls `incidents.list({state:'open', since: epoch, limit:100})` with no filter (`status-page.service.ts:185-196`) and `IncidentRepository.listRows` selects `notification_incidents` with only a date predicate (`inbox/repositories/incident.repository.ts:145-166`). `deriveOverallState` counts the global `openTotal` (`:239-246`). A visitor sees every open incident in the install (title/severity/timing); with organizations enabled (`migrations/.../0120_tenant_columns/migration.sql:37-67`) this is cross-tenant. Even single-org it leaks services outside the published tree (unknown service ids become “a resource”, `status-page.model.ts:44-58`).
- **The preview is not the public page.** Preview derives state only from `service.active` (`domains/status-page/model.ts:78-131`) and never considers check degradation/“no checks run” (`:245-337`); the public page uses check verdicts and requires a checked service for “Operational” (`status-page.model.ts:103-116,147-175`). The preview shows ports/bindings and drafts visitors never see (`page.tsx:419-448,386-401`) and a “Recently resolved” panel the public page lacks (`:595-679`), while omitting the configured title/message and per-component check state.
- **Publish bypasses server-side value validation.** `GroupRepository.apply` validates setting **keys** (`group.repository.ts:1187-1200`) but not values; only the single-setting patch path calls `validateGroupSettingValues` (`group-settings.service.ts:262-272`). Slug format/length and enabled→slug are client-only (`publishing-panel.tsx:104-156`).
- **Slug uniqueness is unenforced and global.** The public repository returns `null` when more than one published root claims a slug (`status-page.repository.ts:177-186`); there is no reservation/unique index, so any owner can squat or collide (404 for all). The repository filters by legacy `ownerId` (`:34,196`), not `organizationId`.
- **Publish is fire-and-forget with an optimistic toast.** `save()` calls `apply`, which toasts and returns (`publishing-panel.tsx:158-192`); the real `groups.save` happens later (`tree/store.ts:280-313`), and a failure reverts with a separate toast while the panel may already have said “Published”.
- **Unpublish is stale for 5 s.** BFF caches by slug for 5 s and never rechecks `enabled` (`status-page.service.ts:43,142-163`), contradicting “Turning this off answers 404”.
- **“Indexable” is false in practice.** `status/[slug]/page.tsx:1` is `'use client'`; the server-rendered state is a skeleton (`:309-321`); `generateMetadata` claims indexability (`status/[slug]/layout.tsx:5-8`), `robots.ts` allows `/status/`, but `sitemap.ts` lists no slug.
- **BFF reads project tables directly** (read-only SELECTs; no writes) (`status-page.repository.ts:85-251`), bypassing project access/validation and missing org scoping.
- **Checks are real but unscoped.** Fleet probes every 5 min under a leader lease and stores samples (`status-check-scheduler.ts:34,52-65,81-105`); the BFF checks operator route passes `undefined` = all enabled checks (`status-page.controller.ts:46-52`; fleet `:181-195`), and the unauthenticated public fleet procedure accepts arbitrary UUIDs/omission (`status-checks.controller.ts:45-63`).
- Public open incidents truncate at 100 with no `hasMore` (`status-page.service.ts:32-33`); the verdict uses `openTotal` but only counts the first page.
- Publishing has no dedicated role/step-up or named audit (`groups.controller.ts:90-99`; mapper emits generic `group.apply`, `platform-audit.mapper.ts:194-200`); the checks read is a POST audited as `status-checks.mutation` on every page load (`platform-audit.mapper.ts:1101-1116`).
- No public-lane/domain/TLS model: URL is `window.location.origin + /status/<slug>` (`publishing-panel.tsx:82-85`), and the default console visibility is private (`config.service.ts:49-50,140-143`).
- The publishing panel is an infinite skeleton when the tree read fails (requires `ready && root`; `:207-213`) and can reset the draft on any tree identity change (`:76,89-94`).
- Positive: synthetic checks are real; the public payload strips hosts/errors/issuers (`status-page.model.ts:72-115`); anonymous reads say “not checked” rather than inventing green; URL-persisted search/group/state/sort on the admin table.

## 4. Remove / merge / rename

Routes: **no route is dead and none should be removed.** The two callbacks are externally entered (`domains/integrations/model.ts:164-166`; `github-account.controller.ts:361-367`), `apps/[id]` is linked from the list, and every other route is linked from nav/tabs/overview. The problems are naming and duplicate projections, not dead URLs.

1. **Merge `/settings/integrations/webhooks`'s outbound panel into `/settings/integrations/notifications`.** Keep the inbound GitHub panel; retitle the route/tab **“Endpoints”** and replace the channel table with a summary + “Manage in Notifications”. The second projection has no test/last-attempt and already drifts (`integrations/services/webhooks.service.ts:57-64`).
2. **Rename `/settings/integrations/deliveries` → “Notification delivery log”** (label only; keep the route for now) and link it from Notifications. It is the identity ledger, not the webhook ledger.
3. **Remove `PushPanel` from `/settings/integrations/notifications`** (`page.tsx:25,404`); personal devices belong on `/settings/notifications` only.
4. **Keep `/settings/webhooks` as its own page but move its navigation home.** Today it is a top-level Work-rail item (`lib/nav.ts:116-120`), absent from the Settings overview (`settings/page.tsx:67-124`) and duplicated as an Integrations tab name. Put it under Settings (“Webhook subscriptions”), add an overview row, and cross-link both directions.
5. **Keep `/settings/secrets` and `/settings/secrets/providers` separate** (inventory vs external managers) but align names (“Platform secrets” / “Secret providers”) and cross-link; today neither links the other.
6. **Rename `/settings/build-servers` to “Build server”** or implement the list the contract note anticipates (`runtime/modules/build-servers.ts:16-19`). A plural route with a singleton document is the mismatch users notice first.
7. **Do not merge log drains into webhooks.** They are different transports with different failure semantics; add cross-links instead.
8. **Settings tab bar is missing routes.** `apps/dashboard/src/app/(app)/settings/layout.tsx:11-28` omits `/settings/log-drains` (and `/settings/preferences`) while the sidebar and overview include log-drains; there is no active tab on that route and no tab back to it. Derive the tab list from one registry.

Dead code to delete (or wire):

| Item | Where | Action |
|---|---|---|
| Duplicate secrets screen + spec | `apps/dashboard/src/app/(app)/settings/secrets/_components/{secret-panel.tsx,retire-model.ts,retire-model.spec.ts}` | Delete; nothing imports them, and the live page uses `domains/settings/secret-screens`. |
| `ServiceSecretReferencePicker` | `domains/secrets-providers/reference-picker.tsx` | Wire into Variables/Build or delete. |
| `ChannelIntegration` | `domains/integrations/components/integration-overview.tsx:590-596` | No caller. |
| `logDrains.status` | `packages/contracts/bff/modules/log-drains.ts:29` + BFF controller | Unused; consume it for the queue panel or remove. |
| Gitea account CRUD | BFF + contracts + source picker | Backend exists, dashboard drops it; wire or remove from scope. |
| Bitbucket integration | `bff.module.ts:190`, contracts `:1119-1194` | Full backend, zero dashboard usage; wire or remove. |
| GitLab update | contract `:1040-1058`, fleet controller | No hook/sheet; a broken GitLab account can never be fixed from the UI. |
| Project `WebhookService` raw secret path | `apps/api/tier/project/src/modules/project/services/webhook.service.ts:39-43` | No BFF/dashboard caller; another webhook vocabulary to reconcile. |
| `storedSecrets.legacy`/`plaintext`, `currentFingerprint` | contract `settings.ts:292-321` | Computed, never rendered. |

## 5. Top 12 issues

1. **P0 — the public status page publishes every open incident in the install** and counts them in the verdict. `status-page.service.ts:185-196,239-246`; `incident.repository.ts:145-166`. Scope by the published services + owner/organization (or remove incidents from the public page) before anyone points a real domain at it.
2. **P0 — platform webhook signing secrets are unrecoverable.** Generated at create (`webhooks.rules.ts:169-183`), never returned (`contracts/runtime/modules/webhooks.ts:336-342`; `webhooks.service.ts:148-166`), and rotation's guidance points at a store that does not exist (`page.tsx:506`). Every generated/rotated subscription is unusable for HMAC verification until re-edited.
3. **P0 — GitHub App manifest `state` is a placebo.** Generated (`github-account.controller.ts:352`), embedded (`:398`), required (`integrations.ts:999-1001`), then ignored by BFF and fleet (`git-providers.service.ts:323-330`; `github-account.controller.ts:411-421`). Missing CSRF/state validation on a privileged “store app credentials” action; exploit chain not runtime-verified.
4. **P1 — any authenticated session can list secret-provider key names and force credential use.** `keys`/`status` are `requireAuth` only in BFF and runtime (`secrets-providers.controller.ts:100-120`; runtime `:95-118`), unlike every write on the page.
5. **P1 — no replay/redeliver anywhere, and the notification ledger is lossy.** Webhook contract offers no replay (`runtime/modules/webhooks.ts:402-411`); identity keeps one upserted row per event/channel (`shared/.../notifications/repository.ts:490-520`) and exposes no attempt detail. Dead-letter and “suppressed” are terminal debugging states.
6. **P1 — the console node's bootstrap form saves fields it never stores.** region/zone/version/roles/routing/consistency are accepted, toasted as saved, and discarded (`mesh.controller.ts:153-194,309-321`); the config facade (`ConfigService.set`) also reports `applied:true` for the same no-ops (`config.service.ts:265-335`).
7. **P1 — log drains do not drain service/runtime logs, despite the copy and contract.** Only `DeploymentRepository.insertLog` reaches the sink (`deployment.repository.ts:2915-2936`); `RuntimeLogsRepository.insertLogs` never does (`runtime-logs.repository.ts:189-209`). Delivery errors are also redacted without the drain's own secret (`log-drain.sender.ts:124-132`).
8. **P1 — 403 is laundered into “not checked” or a generic outage, and admin controls are always rendered.** `optional()` swallows every failure (`screen-read.service.ts:120-207`) and `failedSources` keeps only names (`integrations/mappers.ts:274-282`); only `/settings/node` and `/settings/secrets` render a real denied state (`source-gate.tsx:31-49`). None of these pages use `useAccessCapabilities` (only `/access/*` does).
9. **P1 — the status-page publish path has no server guards and the preview is a second derivation.** `groups.apply` does not validate setting values (`group.repository.ts:1187-1200`), slugs are unreserved and colliding (`status-page.repository.ts:177-186`), publish is fire-and-forget with an optimistic toast (`publishing-panel.tsx:158-192`), the cache holds a stale live page for 5 s (`status-page.service.ts:43,142-163`), and preview/public disagree (`domains/status-page/model.ts:78-131` vs `status-page.model.ts:103-175`).
10. **P1 — the install callback binds an arbitrary installation id to an app by name.** `install-callback/page.tsx:20-29`; `github-account.controller.ts:458-471`; no unique name (`github-provider.ts:34-54`). Add a nonce and verify the installation's app id.
11. **P1 — the integration detail and token flows report false facts.** Soft 404s (`apps/dashboard/src/app/(app)/settings/integrations/apps/[id]/page.tsx:29-84`), “Not installed”/“0 repositories” for PATs (`github-account.controller.ts:45-47,646-657`), fabricated repo `updatedAt` (`:698`), and swallowed check/repo reasons (`integration-overview.tsx:359-413`).
12. **P1 — live probes outlive the browser proxy and refused tests toast as success.** 15 s build probe (`build-server.probe.ts:22`), 45 s provider probe (`secrets-provider.service.ts:101`), tens-of-seconds registry scans (`registry-api.client.ts:20-22,418-489`) vs 10 s proxy headers (`api-proxy.ts:10`); `useMutationToast` always success-styles resolved mutations (`use-mutation-toast.ts:58-63`), so `{delivered:false}`/`{ok:false}` reads green.

Also P1 but capped out of the list: event-catalog/producer drift (`events.registry.ts:68-121` vs `event-catalog.ts:122-137`; `service-health.service.ts:368-384`), and unguarded registry deletion (`fleet registries.service.ts:374-385`).

## 6. Backend & contract gaps

**Contract fidelity / architecture.**
- Three of these screens' public contracts are **re-exports of service contracts**, not screen-shaped views: `packages/contracts/bff/modules/webhooks.ts:1-40` (full re-export of `@deployer/runtime-contracts/modules/webhooks`), `log-drains.ts:1-25` (same for log drains), and partly `build-servers.ts:1-25` / `secrets-providers.ts:1-25` (they `export *` the runtime contract and add a few local procedures). The BFF controllers are deliberate pass-throughs with `accessDelegated` (`bff/.../webhooks/controllers/webhooks.controller.ts:17-38`), which contradicts `apps/api/ARCHITECTURE.md` (“The BFF is not a proxy… a single pass-through call is a design smell”). Consequence: a runtime rename is a dashboard break, and the console cannot reshape a payload without editing the runtime. By contrast `registries.ts` is genuinely screen-shaped and derives `kind` in the BFF (`registries.ts:1-30`) — the pattern the others should follow.
- `packages/contracts/bff/modules/integrations.ts` is 1,343 lines and mixes five domains (git providers, channels, deliveries, webhooks, push); `secrets` has no namespace of its own (under `settings`, `settings.ts:496-530`), so clients looking for `secrets.*` find nothing.
- Missing procedures: `integrations.gitProviders.get(id)` (no 404 path), webhook `redeliver(deliveryId)`, log-drain `flush`, registry reference lookup, provider `hasPassword`/cheap cached status, status-page `publish`, secret `reseal`.
- Dropped output fields: git-provider per-source `reason` (`integrations.ts:130-131`), notification delivery `incidentId`/`ruleId` (`mappers.ts:142-155`), repo `updated_at` (`github.service.ts:341-363`), webhook `requestPayload`/`responseBody` (returned but unrendered), `storedSecrets.legacy`/`plaintext`.
- `githubAppCheck` on an unknown id returns success-shaped `installed:false` (`git-providers.service.ts:94-114`; fleet `:611-614`), not 404.

**Data model / scoping.**
- Status page reads project tables from the BFF (`status-page.repository.ts:85-251`) and filters by legacy `ownerId` (`:34,196`) while groups/services carry `organizationId` (`migration.sql:37-67`). Status-check tables live outside `packages/nest/schema` and `table-ownership.ts` (`status-checks.tables.ts:14-26`).
- Public incidents are unscoped (`status-page.service.ts:185-196`); the checks operator/public fleet procedures accept arbitrary or omitted service ids (`status-checks.controller.ts:45-63`).
- Node: no columns for the fields the contract advertises (`node-config.ts:29-187`); `database_url` is plaintext (`:79-80`).
- Registry rows have no provenance/`updatedBy`, no default/push-target field, no reference index.

**Audit.**
- No named platform-audit action for webhook create/rotate/delete/test, log-drain create/update/delete/test, build-server save/TLS, registry credential CRUD, secret-provider upsert/rotate/delete, platform-secret rotate/retire, or status-page publish. They all fall through to `<namespace>.mutation` with path metadata (`platform-audit.mapper.ts:1101-1116`); `PLATFORM_AUDIT_ACTIONS` has no settings actions (`platform-audit-events.ts:13-25`).
- Conversely, `POST /status-checks/list` (a read) is audited as a mutation on every page load (`platform-audit.mapper.ts:979-1016`).

**Secret lifecycle & signing.**
- Webhook: generated secret never returned; no read/export; rotate with no input in the UI.
- Notification webhook channels: signing optional (`channel-config.ts:92-99`), header name shared with platform webhooks but scheme incompatible (`v1=<unix>.<eventId>.<body>` vs `sha256=<ISO>.<body>`); no `signingConfigured` in the read.
- Three outbound signing implementations total (platform webhooks, notification channels, env operator relay `operator-webhook.notifier.ts:13-14,160-175`).
- Node DB URL plaintext; retire recovery depends on a removed `reseal-secrets` CLI.

**Event catalog.**
- Two independent catalogs: `EVENT_REGISTRY` (`events.registry.ts:49-267`) and a hardcoded webhook array (`runtime/modules/webhooks.ts:33-63`, duplicated in `domains/webhooks/model.ts:16-129`).
- `service.down`/`service.up` are emitted (`service-health.service.ts:368-384`) but marked `planned` and excluded from switches (`events.registry.ts:77-94`; `event-catalog.ts:122-137`).
- `deployment.recovered`, `node.silent`, `platform.health.*` are offered/claimed live with no literal producer (`events.registry.ts:68-121,249-260`; grep found none).

**Timeouts.**
- Browser proxy waits 10 s for headers (`api-proxy.ts:10`); build probe 15 s, provider probe 45 s, registry tag/browse scans up to tens of seconds. Security-relevant results become 504s.

## 7. Cross-cutting safety & UX

- **Secrets are never re-displayed** in any of these screens (verified: no value fields in webhook/channel/registry/provider/build-server/node/secret views; targets masked). The gaps are lifecycle (unrecoverable generated secrets) and *error-path* leakage (log-drain delivery errors), not list/detail re-display.
- **Destructive actions are confirmed but rarely typed.** Delete dialogs exist for integration, webhook, channel, registry, provider, log drain, secret retire, instance revoke, but none in this scope uses `ConfirmDialog`'s `confirmPhrase` (`confirm-dialog.tsx:50-51`; the prop is used elsewhere, e.g. `databases/[databaseId]/_components/ha-tab.tsx:481`, `settings/account/_components/data-panel.tsx:99`). Deleting a GitHub app also does not say the remote app stays installed or which services break.
- **Role gating is server-side only.** Writes are operator/admin-gated in the BFF or service, but every page in scope with write controls except `/settings/secrets` (which uses `SourceGate`) renders them to all viewers; none of these pages uses `useAccessCapabilities` (only `/access/*` does). The result is a toast-only 403, and with `optional()` sometimes a “not checked” screen instead of “not your role”.
- **`ReadError` supports `status`, `code`, `correlationId` and `details`** (`packages/ui/src/dashboard/feedback/read-error.tsx:13-35`), but every settings page passes only `what`/`onRetry`; users cannot tell 403 from 502 or copy a correlation id.
- **Background refetch failures are silent** wherever `keepPreviousData` is used (integrations, webhooks, registries, build servers, secrets, deliveries); only the embedded registry panel shows a “last successful read” alert. Add one shared stale banner.
- **Test/refused results are success-styled** across webhooks, channels, registries, providers and build servers (`use-mutation-toast.ts:58-63`).
- Mobile: tables use `hideBelow` columns and dialogs are Radix-based; no page-specific keyboard path. Not runtime-verified (see §9).

## 8. Cross-links that should exist

| From | To | Why |
|---|---|---|
| `/settings/integrations/apps/[id]` | `/audit` filtered to this app; `/services` filtered to `providerAppId` | Audit and blast radius before delete. |
| `/settings/integrations/webhooks` | `/settings/webhooks` | Two different “webhook” systems with one shared name. |
| `/settings/integrations/deliveries` | `/settings/webhooks` ledger; `/settings/alerts` incident | Different ledgers; today neither is discoverable from the other. |
| `/settings/integrations/notifications` | `/settings/notifications`; `/settings/alerts` | Personal routing vs platform channels vs rules/silences. |
| `/settings/log-drains` | `/logs`; `/audit` | Drains copy logs; deliveries need an audit trail. |
| `/logs` | `/settings/log-drains` | “Copy these logs elsewhere” belongs on the logs page. |
| `/settings/status-page` | `/status/<slug>` (when live); `/settings/alerts`; `/audit` | Open the real page, see incident rules, audit publishes. |
| `/settings/node` | `/fleet/nodes/<id>`, `/fleet/membership`, `/fleet/mesh` | The badge computes a link (`console-node/hooks.ts:60-63`) and never renders it. |
| `/settings/secrets` | `/settings/secrets/providers`; `/fleet` | Sibling screens; empty state mentions Fleet as plain text. |
| `/settings/build-servers` | `/settings/registries` | “Registry configured” can pass with no matching credential. |
| `domains/tree/readiness.ts:331-341`, `uses-model.ts:67-74` | `/settings/secrets/providers` | They currently send “Connect a secret manager” to `/settings/integrations`, which has no secret manager. |

## 9. Unverified

- **Exploitability of the manifest-state gap.** The code omits state validation; whether a crafted GitHub manifest `code` can be completed against an admin session (GitHub code lifetime/redirect rules) was not run.
- **Tenancy.** Whether organizations are enabled in the target deployment and whether multiple `ownerId` root trees coexist. This decides whether the status-page incident leak is cross-tenant or “only” cross-service.
- **Fleet reachability.** Whether the fleet HTTP surface is reachable outside the BFF; this sets the severity of the unscoped `/status-checks/public` and `/status-checks/list`.
- **Proxy abort semantics.** Whether a 10 s Next proxy abort cancels the in-flight BFF/runtime probe or leaves it running.
- **Runtime replicas.** Whether the fleet runs more than one runtime process (decides how misleading build-server capacity is).
- **Migrations.** Whether the tenant/status-check/webhook migrations are applied in the target DB; schema was read, not the live DB.
- **Role membership in practice.** Who holds `push:stats`, `platform.secret` and the operator roles; capability definitions were read, not a live session.
- **`orpc.*.key()` invalidation** of child queries (deliveries/status) under the installed oRPC/TanStack version; patterns are consistent but not executed.
- **Whether a `reseal-secrets` binary ships outside this repo** (only `archive/` and the library exist here).
- **Visual/mobile/keyboard behavior.** Static audit only; no browser run. The two-`<h1>` and missing-tab-highlight findings are static readings.
- **GitLab host uniqueness.** GitLab credentials resolve by host, not account id (`gitlab-credentials.service.ts:88-102`); exact breakage on delete depends on host collisions.
- Nothing was installed, built or tested by this audit.

## 10. Verification log

Personally re-checked against HEAD `6f3cab88b` (unchanged through `eabe7d719` for these paths):

- Manifest start creates `stateToken` and embeds it (`fleet .../github-account.controller.ts:352,398`), while `manifestCallback` consumes only `input.code` (`:411-424`); BFF forwards both and validates neither (`git-providers.service.ts:323-330`); contract requires `state` (`integrations.ts:999-1001`).
- Webhook create/rotate return `webhookSchema` only (`contracts/runtime/modules/webhooks.ts:336-342,374-384`); `toView` exposes `secretConfigured`/`secretRotatedAt` only (`webhooks.service.ts:148-166`); `resolveWebhookSecret` generates when omitted (`webhooks.rules.ts:169-183`).
- Public status page composes `incidents.list({state:'open', since: epoch})` (`status-page.service.ts:185-196`); the incident repository filters only by date (`incident.repository.ts:145-166`); `toPublicIncident` replaces unknown service ids with “a resource” but keeps the title (`status-page.model.ts:44-58`).
- `mesh.updateNodeConfig` persists only nodeId/strategy/meshUrls/databaseUrl/tokens (`mesh.controller.ts:153-172`) and returns hardcoded nulls for region/zone/roles/modes (`:174-194,309-321`).
- `optional()` swallows every failure including 403 and records only a reason string (`screen-read.service.ts:120-207`).
- Providers `keys`/`status` require only `requireAuth` in BFF (`:100-120`) and runtime (`:92-118`).
- Browser proxy header budget is 10 s (`api-proxy.ts:10`); build probe is 15 s (`build-server.probe.ts:22`).
- Log drains: the only sink call is in `DeploymentRepository.insertLog` (`deployment.repository.ts:2915-2936`); `RuntimeLogsRepository.insertLogs` has no drain path (`runtime-logs.repository.ts:189-209`).
- Duplicate secrets components exist under `app/.../settings/secrets/_components` with no importers; the live page uses `domains/settings/secret-screens`.
- Registry sheet renders type/name/address/username/password only (`registry-sheet.tsx:93-137`); `PushPanel` is mounted on both notification pages (`integrations/notifications/page.tsx:25,404`; `settings/notifications/page.tsx:19,103`); integrations page reads only GitHub apps + GitLab accounts (`page.tsx:106-107`).
- Settings tab bar omits log-drains/preferences (`settings/layout.tsx:11-28`); `/settings/webhooks` is a top-level Work-rail item (`lib/nav.ts:116-120`).
