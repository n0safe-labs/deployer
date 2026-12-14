# 23b — Marketplace and extension operations

> **Status:** operational design over [23](./23-plugin-platform.md) Phase 1–3; no new tables,
> no new service.
> **Answers:** what an operator sees and does when browsing, installing, configuring, breaking,
> upgrading and revoking an extension; what a maintainer does to publish one; which screen calls
> which procedure and which commands work headless.
> **Read first:** [23](./23-plugin-platform.md) §3 (manifest), §4.2 (convergence), §5 (security),
> §6.7 (conflicts), §7 (storage and procedures), §8 (routes and CLI);
> [23a](./23a-extension-examples.md) (the five reference manifests);
> [24](./24-extensibility-program.md) §24.7 (H7 late-bound registries, H8 per-action breaker,
> H10 different-actor approval, M7 every work-pool node, M8 trust roots from config);
> [17](./17-console-contracts.md) (§1 URL state, §2 table, §3 frame and empty states, §4 dialog
> tiers, §5 capability gates).

**What this document adds to 23.** Four operational rules that the install model needs and does
not yet state, and one additive read-model field:

| Addition | Why it cannot be a screen-only decision |
|---|---|
| **View states are derived, row states are not** (§2.1) | `failed`, `upgrade-available`, `revoked`, `installing` are conditions, not writers; persisting them would create a second writer for one fact. |
| **Uninstall drains in-flight claims** (§2.5) | 23 §3.3 deletes per-node artifacts after disable; a job holding a claim on deleted code is the failure 23 §4.3 exists to prevent. |
| **Escalation approval is one record, one approver** (§5.1) | H10 says a different actor; the screen and the CLI must both read the same approval, or the CLI becomes the bypass. |
| **`extensionId` on attention rows and a deployments filter** (§4.4, §4.5) | "Which extension caused this release to fail" must be a query, not a UI-side join over a log window. |
| `attentionItemSchema.extensionId: string \| null` | additive to `packages/contracts/bff/modules/attention/attention.ts`; every `kind:'extension'` row sets it. |

---

## 0. Ground truth

Everything below reads these and writes nothing else. Column names are exact.

| Fact | Table / contract | Path |
|---|---|---|
| Catalog + versions | `extensions`, `extension_versions`, `extension_publishers` | `packages/schema/src/global/fleet/` (planned tables; nearest current: `registries.ts`) |
| Install + config | `extension_installs` (`state`, `version`, `config`, `configVersion`, `grantedPermissions`, `grantedEgress`), `extension_config_secrets` | same |
| Per-node truth | `extension_node_state` (`node_id`, `extension_id`, `version`, `state`, `health`, `last_error`, `reported_at`) | same |
| Lifecycle/health/dispatch log | `extension_events` (`kind`, `severity`, `message`, `metadata`) | same |
| Mirrors | `extension_mirrors` (`url`, `fileRoot`, `trustedKeyIds`, `lastSyncedAt`, `lastSyncError`, `indexDigest`) | same |
| Fleet procedures | `extensions.catalog.*`, `extensions.installs.*`, `extensions.health`, `extensions.events`, `extensions.contributions`, `extensions.mirrors.*`, `extensions.convergence.*` | `packages/contracts/fleet/modules/extensions/` |
| BFF screen procedures | `extensions.marketplace`, `.detail`, `.installed`, `.install`, `.uninstall`, `.setEnabled`, `.configure`, `.upgrade`, `.health`, `.events`, `.contributions` | `packages/contracts/bff/modules/extensions.ts` |
| Manifest vocabulary | `EXTENSION_KINDS`, `runtimeClassSchema`, `extensionManifestSchema` | `packages/extensions/src/{kinds,manifest}.ts` |
| Compatibility | `checkCompatible`, `EXTENSION_PROTOCOL` | `packages/extensions/src/compat.ts` |
| Resolution + shadowing | `resolveContributions` | `packages/extensions/src/resolve.ts` |
| Table | `DataTable` (`packages/ui/src/dashboard/data/data-table.tsx`); shell contract 17 §2 | — |
| Form owner | `FormSheet` (`packages/ui/src/dashboard/overlay/sheet.tsx`) | — |
| Decision tiers | 17 §4 `DecisionDialog`; today's export `ConfirmDialog` (`packages/ui/src/dashboard/overlay/confirm-dialog.tsx`) | — |
| State word + shape | `StatusMark` / `StatusBadge` (`packages/ui/src/dashboard/data/status-mark.tsx`) | — |
| Message belonging to content | `InlineAlert` (`packages/ui/src/dashboard/feedback/inline-alert.tsx`) | — |
| Empty / filtered / not-checked | `EmptyState`, `NotChecked` (`packages/ui/src/dashboard/feedback/{empty-state,not-checked}.tsx`) | — |
| List URL state | `useUrlState` + `param` (`apps/dashboard/src/lib/url-state/use-search-param.ts`, `.../search-params/search-params.ts`); target grammar `lib/query/**` (17 §1) | — |
| Config renderer | `ValueControl` (`apps/dashboard/src/domains/tree/components/settings/value-control.tsx`), driven by `useSettingsSchema` (`.../tree/schema/use-settings-schema.ts`) | — |
| Secret input | `PasswordInput` (`apps/dashboard/src/components/forms/password-input.tsx`) | — |
| Delivery attempts | `notification_deliveries`; `testChannel` | `packages/schema/src/global/platform/notifications.ts`, `apps/api/shared/src/core/modules/notifications/dispatcher/dispatcher.ts` |
| Inbox rows | `attentionKindSchema`, `deriveAttentionItems` | `packages/contracts/bff/modules/attention/attention.ts`, `apps/api/tier/bff/src/modules/attention/derive-attention-items/derive-attention-items.ts` |
| Nav | `ADMIN`, `DEEP_LINKS` | `apps/dashboard/src/lib/nav/nav.ts` |
| CLI | commander program + plain HTTP client | `apps/cli/src/{main,commands,api}.ts` |

Routes are 23 §8.1's three; the only nav addition is one Settings deep link
(`{ group: 'Settings', href: '/settings/extensions', label: 'Extensions' }`) in
`DEEP_LINKS` plus the Settings index tile in
`apps/dashboard/src/app/(app)/settings/page.tsx`. Extension panels live under `/extensions/…` and
never appear in the rail.

Capability gates use `useCan`/`requireCapability` (17 §5) against the caller's grants from
`access.overview`. Hiding is UX only; every procedure re-checks.

---

## 1. Browse and install

### 1.1 Catalog layout

One list page, two tabs (`installed` is a tab, and a tab is a push-only URL write — 17 §1):

```
/settings/extensions?tab=market|installed&q=…&kind=…&source=…&sort=…&page=…
```

| Region | Content | Source |
|---|---|---|
| Toolbar | `q` free text, `kind` (the eleven `EXTENSION_KINDS`), `source` (`bundled\|mirror\|marketplace\|local`) | `extensions.marketplace` filters; URL |
| Card | name, publisher display name, one-line `description`, kind chips (max 3 + “+n”), pinned/available version, state `StatusMark`, health dot, category chips | `extensions.marketplace` |
| Card footer | install state, `upgrade available` chip, blocked-node sentence when degraded | same |
| Row action | Install / Open / Enable / Update / Disable | BFF mutations |

Cards are the default under `md`; above `md` the same data renders in a `DataTable` with
`primary` on the name column. Sort keys: `name`, `publisher`, `updatedAt`, `installs` (Phase 3
only; absent until the catalog serves a count — a fabricated install count is a fake fact).

Categories are declared, never inferred: `extensions.categories` (seeded from
`manifest.marketing.categories`) with a fixed bootstrap set — **Build & deploy**, **Notify**,
**Networking**, **Registries & secrets**, **Observability**, **Access**. An unknown category in a
manifest is shown in “Other”, not refused (marketing metadata is not a gate).

### 1.2 Trust indicators

Three independent facts, rendered as three separate marks. They never collapse into one
“verified” badge.

| Mark | Derived from | Copy |
|---|---|---|
| **First-party** | `manifest.publisher.id === FIRST_PARTY_PUBLISHER` (`deployer`) and the publisher row exists | “Deployer” |
| **Signed** | `signature.keyId ∈ extension_publishers.key_ids` **and** the key id is in the platform's configured trust roots — never from the mirror being read (M8) | “Signed by `<publisher>` · key `<keyId>`” |
| **Source** | `extension_versions.source` | “Bundled”, “Mirror: `<label>`”, “Marketplace”, “Local” |

Rules:

- A version whose signature does not verify is **not listed at all** in `market`. It appears on the
  mirror's own page (§1.6) as a refused entry with the reason, because hiding it there would hide
  the mirror's breakage.
- `local` is a provenance label, not a trust bypass: the same signature, digest and publisher
  checks run (`packages/extensions/src/signature.ts`). A local version on a platform with no
  configured key is uninstallable, and the UI says which check failed.
- No badge says “verified” from a catalog read alone. The install mutation re-verifies; the badge
  states what the *catalog row* recorded.

### 1.3 Version selection and compatibility

The BFF's `extensions.detail` projects `extensions.catalog.versions` with a server-computed
compatibility verdict per row. The client never evaluates a semver range — `checkCompatible(manifest, DEPLOYER_VERSION)` is the
only implementation (`packages/extensions/src/compat.ts`), and it compares **three** versions:
platform release (`DEPLOYER_VERSION`), extension protocol (`engines.protocol` major), and
`manifestVersion` (exact). See 23 §3.4.

| Version row | UI |
|---|---|
| compatible, not revoked | selectable; radio in the install sheet |
| incompatible platform | shown, disabled, reason “Needs Deployer ^1.5.0 (this is 1.4.2)” |
| incompatible protocol | shown, disabled, “Extension protocol 2; this platform speaks 1” |
| revoked | shown with `StatusMark tone="fault" word="Revoked"` + `revokedReason`; not selectable |
| current install | “Installed” + `StatusMark tone="live"` if converged |

“Latest” is a pointer (`extensions.latest_version`), never a runtime range. Choosing a version
writes that exact string to `extension_installs.version`; an upgrade is a separate mutation.

### 1.4 Permissions preview before install

Before the first write, the sheet shows a fixed three-block review, computed server-side in
`extensions.detail` so the UI never diffs grant lists itself:

1. **Permissions** — every `access.permissions` entry with its human label from
   `PERMISSIONS` (`@deployer/auth/authz`) and a per-row state: *you hold* / *you need it*.
   `settings:manage` is always the install gate (23a §0.2) and is shown first even when the
   manifest does not declare it.
2. **Scopes** — `access.scopes` verbatim, in words: “platform-wide”, “per project”, “per
   environment”, “per service”, “per node”.
3. **Network and secrets** — `access.egress` hosts, and the *names* of `access.secrets` keys
   (never values; there are none yet).

If any required permission is unheld, submit is disabled and the reason is the sentence:
“Installing `deployer.buildpacks` needs `service:deploy`. You don't hold it.” No click that
cannot succeed (17 §4).

### 1.5 Conflicts with existing contributions

Resolution is `resolveContributions` (23 §6.7): core wins; between extensions higher semver,
then higher install id; a loser is reported, never dropped. The install preview uses that same
function on the *candidate* install set:

| Conflict | Preview (before install) | After install |
|---|---|---|
| Contribution id already owned by core | `InlineAlert tone="warn"`: “`headers` is provided by the platform. This extension's `headers` will be shadowed and never used.” | `extensions.contributions.shadowed` row; detail page says “shadowed by core `headers`” |
| Same id already enabled from another extension, candidate wins | “Installs as active; `acme.x` 1.2.0 becomes shadowed.” | shadowed row with both ids and versions |
| Candidate loses on version | “Installs but stays shadowed by `acme.x` 1.4.0.” | same |
| A panel route collides with a core path | refused at install (`schema`) — the manifest's route grammar + the core-path check | — |

Shadowing is not an error and does not block install; it blocks the *expectation*. A degraded
shadowed contribution shows in attention as `'extension'` only when it was expected to serve
(the detail page names it; the inbox does not cry over a deliberately shadowed provider).

### 1.6 Offline and mirror behaviour

The catalog is a cache of verified rows; execution reads installs (23 §7.4). Consequences the
screen must state:

| Situation | Screen | Rule |
|---|---|---|
| Mirror sync failed | `InlineAlert tone="warn"` above the list: “Catalog last synced 3 days ago. Mirror `acme` failed: connection refused.” + “Retry sync” | `lastSyncError`/`lastSyncedAt` from `extension_mirrors`; stale is labelled, never rendered as fresh |
| Never synced | `EmptyState` variant `first-run`: “No catalog yet. Add a mirror or sync the bundled catalog.” | not an error |
| Platform offline from every mirror | list still serves cached rows; installed extensions keep running | 23 §7.4; a failed sync changes nothing else |
| Mirror row disabled | its versions remain listed only on that mirror's page, with “not syncing”; existing installs unaffected | `extension_mirrors.enabled` |
| Mirror adds a new trust root | its `trustedKeyIds` are shown in the mirror editor and require typed confirmation (§7) | M8: trust roots come from configuration, not from the mirror payload |

Mirror editor lives at `/settings/extensions?tab=mirrors` (a tab of the same list page, not a new
route). Fields: label, one of url (`https://` only) or fileRoot (absolute), enabled, trusted key
ids, last sync + digest. It is `admin`-gated on `settings:manage`.

---

## 2. Install state machine and convergence

### 2.1 Row states versus view states

`extension_installs.state` has exactly six values (23 §7.2):
`installed | enabled | disabled | degraded | upgrading | uninstalling`. It has one writer
(fleet). The screen needs more words than that, so the BFF projects an
`ExtensionInstallView.state` that **adds derived conditions without adding rows or writers**:

```ts
// packages/contracts/bff/modules/extensions.ts
type ExtensionInstallView = {
    // … the fleet row …
    state: 'installing' | 'installed' | 'enabled' | 'disabled' | 'degraded'
         | 'upgrading' | 'uninstalling' | 'failed' | 'revoked'
    /** Convergence, computed from extension_node_state + the required node set. */
    convergence: { required: number; active: number; stale: string[]; failed: string[] }
    /** Breaker per (extension, action); empty when closed. */
    breakers: readonly { action: string; failures: number; windowSeconds: number }[]
    upgradeTo: string | null
}
```

| View state | Derived when | Persisted as |
|---|---|---|
| `installing` | a `create` is in flight (client-side, until the response) | — (nothing) |
| `upgrade-available` (chip, not a state) | `extension.latestVersion > install.version` and that version is compatible | — |
| `failed` | row `degraded` **and** (a breaker is open **or** a required node reports `failed`) | row stays `degraded` |
| `revoked` | `extension_versions.revoked_at` is set for the installed version | row is set `disabled` by the revocation sweep |
| `degraded` | row `degraded`, or row `enabled` with `required ⊄ active` (converging) | row `enabled` until the bounded wait expires |

Why: `failed` is a health judgment over `extension_events` + node rows; `revoked` is a fact on the
version row. Writing either into `extension_installs.state` would give one fact two writers and
would need a new pg enum member for a condition the health sweep already owns.

Bounded wait: enable writes `enabled`, the convergence watcher flips the row to `degraded` if the
required set is not `active` within **120 s** (one 60 s poll plus one report cycle; constant in
the fleet extension module). The view is `degraded` from the first second; the row catches up.

### 2.2 What each state looks like

One mark per state, shape + word (`StatusMark`), never colour alone. `motion` is reserved for work
in flight; a broken extension is `fault`, never orange.

| View state | `StatusMark` | Card line | Detail actions | Contributions resolve? |
|---|---|---|---|---|
| `installed` | `idle` “Installed” | “Installed, not enabled” | Enable, Configure, Uninstall | no |
| `enabled` | `live` “Enabled” | “Enabled · `<n>`/`<n>` nodes” | Disable, Configure, Update | yes |
| `degraded` (converging) | `motion` “Degraded · converging” | “2 of 4 nodes on 1.3.0” + node names | Disable, Configure; Update hidden while upgrading | **no** for new work; existing claims finish |
| `degraded` (failing) | `fault` “Degraded · failing” | “Breaker open for `send` · 12 failures in 5 min” | Disable, Configure, Re-enable | no |
| `upgrading` | `motion` “Upgrading 1.2.0 → 1.3.0” | “3 of 4 nodes staged” | Roll back to 1.2.0 (same mutation) | the *old* version resolves until activation |
| `uninstalling` | `motion` “Removing” | “Removed from 2 of 4 nodes” | none (the drain is bounded by §2.5) | no |
| `failed` | `fault` “Failed” | last error, one line, extension-named | Disable, Configure, Re-enable | no |
| `disabled` | `idle` “Disabled” | reason if there is one (“disabled by operator”, “revoked”) | Enable, Configure, Uninstall | no |
| `revoked` | `fault` “Revoked” | “1.3.0 was revoked: `<reason>`” | Enable (only a non-revoked version), Uninstall | no |
| `upgrade available` | extra chip | “1.3.0 available” | Update | unchanged |

A `notChecked`/`NotChecked` mark is used when `extension_node_state` has no row for a required
node and no report is within the poll window: “No report”. Never a green dot from an unread
source (23 §8.1, 17 §6).

### 2.3 Transitions

```
available ─create────► installed ─setEnabled(true)──► enabled ⇄ disabled
                          │                            │
                          │                            ├─ required ⊄ active ─► degraded
                          │                            └─ breaker open ─────► degraded + failed view
                          │
                          ├─setEnabled(false)─► disabled ─setEnabled(true)─► enabled
                          ├─upgrade(v)────────► upgrading ─┬─ all active ─► enabled
                          │                                └─ gap/timeout ► degraded (old version stays)
                          └─remove────────────► uninstalling ──► removed
enabled|degraded ── version revoked ──► disabled (view: revoked)
```

| Transition | Procedure | Refuses when |
|---|---|---|
| create | `extensions.installs.create` | schema, digest, signature, publisher, compat, permission, egress, config invalid (23 §5.3, 23a §0.2) |
| enable | `extensions.installs.setEnabled {enabled:true}` | contribution collision with a core id is allowed (shadowed); collision with a *candidate must-win* is not. Convergence timeout ⇒ `degraded`, not a rollback. |
| disable | `extensions.installs.setEnabled {enabled:false}` | never — disable is always available and unbinds registries before the row write (H7) |
| configure | `extensions.installs.configure` | config invalid, egress not declared, secret literal |
| upgrade | `extensions.installs.upgrade` | target incompatible/revoked/bad signature, escalation unapproved (§5.1) |
| remove | `extensions.installs.remove` | `in-use` (a channel row references the kind) or claims still draining (§2.5) |

### 2.4 Per-node convergence view

`extensions.health` returns one row per required node, from `extension_node_state`, joined with
the required set computed by the leader:

- **required set** — `node-local` placement: every node in the work pool. `mesh-wide`: the one
  placement that runs it. M7: a `swarm-global` install needs *every* work-pool node; one missing
  node is `degraded`, not “mostly fine”.
- **declarative** (`runs.class: 'declarative'`): no convergence. The page says
  “declarative: no node convergence” with `StatusMark tone="idle"`, not a green dot (23a §5.6).

Table columns (`DataTable`, `primary` on node, `hideBelow` on the rest):

| Column | Cell | Notes |
|---|---|---|
| Node | display name + short id | links to `/fleet/nodes/<id>` |
| Pinned | `extension_installs.version` | same for every row; repeated so a stale row is obvious |
| Reported | `extension_node_state.version` | bold when ≠ pinned |
| State | `StatusMark`: `active`→live, `pending`→motion, `stale`→motion, `failed`→fault | words from the enum |
| Health | healthy/unhealthy/unknown | `unknown` is idle “No probe”, not live |
| Last error | `last_error`, truncated, full text in the row's sheet | `<time>` for `reported_at` |
| Reported at | relative instant + absolute on hover | a silence older than 2 poll windows renders “no report” (§2.2) |

A `stale` node is the sentence the operator needs before a deploy: “New builds that could land on
`node-b` are refused until it reports 1.3.0.” The deployment error must name the node too
(23 §10.2).

### 2.5 Actions that are safe while a deployment is running

The claim is the boundary: a job records `{ extensionId, version }` when it resolves a
contribution and finishes on it (23 §4.3). Late-bound registries (H7) mean a disable is visible to
the *next* resolve, not to a claim already taken.

| Action during a release | Safe? | What the running release does | What the UI says |
|---|---|---|---|
| Configure | yes | keeps its claim; a value read per call (channel send) sees the new config on the next call | “Applies to new calls. This release keeps the configuration it started with.” |
| Disable | yes | finishes on the pinned version; logs carry `metadata.extensionId`/`extensionVersion` | `DecisionDialog level="none"`; if a `blocking` hook is the contributor, add “The release in progress is not stopped.” |
| Upgrade | yes (staged) | finishes on the old version; new claims get the new one after activation | “Starting a release now uses 1.2.0 until every required node reports 1.3.0.” |
| Roll back | yes (staged) | identical to upgrade; the release in flight is untouched | “Same as an upgrade, to an older version.” |
| Revoke | yes | finishes on the revoked version; new work refused | “Work already running finishes. Nothing new starts.” |
| Uninstall | **not immediately** | waits for claims to drain before deleting node artifacts | `uninstalling` shows “Waiting for 2 releases to finish”; after the drain deadline (default 15 min) it is refused `in-use` and names the releases |
| Mirror sync | yes | touches catalog rows only; installs are read from `extension_installs` | no banner |

Uninstall drain is this document's rule, implemented in `extension-install.service.ts`: disable,
wait for claims (bounded), delete per-node artifacts, then the row. The wait is the same mechanism
`extensions.desired` already carries — the node is told to remove, and reports the removal.

Disable during a release for each runtime class, concretely:

- `webhook` channel: in-flight POST finishes; the adapter is already resolved.
- `worker`: the container stops receiving new claims; an in-flight oRPC call completes on the
  30 s claim.
- `in-process` builder: the strategy object held by the job remains valid; the registry no longer
  resolves the id.
- middleware kind: no release is “in flight”; the last published ingress document keeps serving
  until a successful publish (22 §4.1). The chain editor greys the entry and “Explain” says inert.

---

## 3. Configuration UX

### 3.1 Forms generated from the manifest

One renderer, three consumers: install config, a contribution's `fields`
(`notificationChannels[].fields`, `middlewareKinds[].fields`), and a settings field kind's row
shape. All three are the `SettingSpec` subset (`settingSpecSubsetSchema`, 23 §3.1) rendered by
`ValueControl` (`apps/dashboard/src/domains/tree/components/settings/value-control.tsx`) under
`useSettingsSchema` (`apps/dashboard/src/domains/tree/schema/use-settings-schema.ts`). There is no
extension-specific form component; a new control is a core change (23 §6.6).

Layout rules:

- Group by `field.section` in `settingSectionIdSchema` order (the existing sections — an
  extension cannot add one). A `FormSheet` on the detail page; sections inside it.
- `control.type` is one of the seven existing controls. `rows` shape comes from
  `settingSpecSubsetSchema`'s container, not a second row editor.
- `hint` renders under the label, always as text (never a tooltip-only hint): it is the
  publisher's instruction and is the only place a self-hosted URL rule can be explained.
- `default` is materialized by the server at install (`materialize config defaults`, 23 §3.3), so
  the form opens with real values, not placeholders pretending to be values.
- `checks` are evaluated in the client for immediate inline feedback **and** on the server as the
  authority. The client evaluation is a preview and never says “saved”.

### 3.2 Secret fields

`access.secrets` names the keys; `settingSpecSubsetSchema` derives `secret` from that list, so a
field cannot claim secrecy the runtime will not honour (23 §3.1).

| Display | Behaviour |
|---|---|
| Never configured | empty `PasswordInput`, label + hint, required marker only if the deployer path needs it |
| Configured | `PasswordInput` disabled showing `configured` and `maskedHint` (e.g. `…a1b2`), plus a **Replace** action |
| Replace | enables the input; empty on save keeps the stored value (the channel sheet's existing rule) |
| Clear | a separate `DecisionDialog level="consequence"`: “Remove the stored `token`? Deliveries fail until it is set again.” |
| Read | `{ key, configured: true, maskedHint }` only — no procedure returns a value (23 §5.2) |

A secret key sent in `config` instead of `secrets` is `settings_invalid` (`secret_literal`), and the
form maps that issue onto the field, not onto a toast.

### 3.3 Test and verify

“Test” is a real call whose result is persisted. There is no generic `test()` in the manifest and
this document does not invent one; the action is per contribution kind, and only appears when the
platform already has the capability:

| Contribution | Action | What happens | Where the result lives |
|---|---|---|---|
| notification channel | **Send test** | `NotificationDispatcher.testChannel` → a real delivery with `eventType: 'notification.test'` | a `notification_deliveries` row, read back by the channel list |
| registry provider | **Test** | the existing registry credential check (`Settings → Image registries`) | `registries.lastTestedAt`-equivalent read already on that screen |
| builder / runner / middleware kind / panel / settings field kind | **Check convergence** | `extensions.health` — no fabricated probe | `extension_node_state` + `extension_events` |
| worker class (Phase 2) | **Check health** | the container's healthcheck via the host | `health` on the node row |

Three rules:

1. A test is a delivery (23a §1.6), so **a failed test counts toward the breaker**. The button
   result says so: “Test failed: ntfy answered 401. This counts toward the breaker (1 of 5).”
2. A test never writes a green state the platform did not observe. A kind with no probe shows
   “No test available” with the reason, or the convergence action — never a disabled button with
   no explanation.
3. “Verify” on the config form re-runs the save path's validation and returns the same issues
   without writing. Implemented as `extensions.installs.configure` with `dryRun: true` in the
   BFF input (additive field); the fleet service runs the identical validation branch, so a
   “verified” value cannot fail on save for a different reason.

### 3.4 Validation feedback: extension versus core

Both layers return `SettingsInvalidData` (`settings_invalid`) with the same issue shape, so the
form has one error renderer. The BFF adds one field the client needs to attribute correctly:

```ts
// packages/contracts/bff/modules/extensions.ts
type ExtensionConfigIssue = {
    path: string; key: string; code: string; message: string
    condition?: unknown
    /** Who wrote the rule. Derived from the code, once, in the BFF mapper. */
    origin: 'extension' | 'platform'
}
```

| `code` | `origin` | Who wrote the rule | Copy treatment |
|---|---|---|---|
| `check_failed` | `extension` | the manifest's `checks` (e.g. “Pin the builder image by digest.”) | field error, message verbatim, prefixed “`deployer.buildpacks` requires:” once per form, not per field |
| `check_failed` from `middlewareKinds[].validate` | `extension` | the kind's `validate()` (e.g. “HSTS needs HTTPS…”) | form-level `InlineAlert tone="warn"`, not a field error, because it is cross-field |
| `unknown_key` | `platform` | the subset schema | field removed on next load; the alert names the key |
| `secret_literal` | `platform` | the secret boundary | field error on that key: “`token` is a secret. Send it as a secret value.” |
| `egress-not-declared` | `platform` (`ExtensionRefused`) | install/configure gate | form-level `InlineAlert tone="danger"`: “`ntfy.example.com` is not in this extension's egress list (`ntfy.sh`, `*.ntfy.example.com`). The publisher must declare it.” |
| `incompatible-platform` / `incompatible-protocol` / `unknown-signer` / `bad-signature` / `digest-mismatch` / `revoked` / `unknown-permission` | `platform` (`ExtensionRefused`) | install/upgrade gate (23 §5.3) | `InlineAlert tone="danger"` with the reason **verbatim**; never a paraphrase, so the CLI and the UI read the same string |

Deriving `origin` from `code` is one function in the BFF mapper; it is not a second validation.
Code is the discriminator because the issue shape is shared with settings (20/21) and widening
`SettingsInvalidData` itself would change a core contract for a screen concern.

### 3.5 Where values live

| Scope | Store | Read | Who writes |
|---|---|---|---|
| Per install, non-secret | `extension_installs.config jsonb`, `config_version` | install detail; never in a log line | `extensions.installs.configure` |
| Per install, secret | `extension_config_secrets.value` (`encryptedText`), one row per key, unique `(install_id, key)` | `{configured, maskedHint}` | same mutation |
| Per node | **no operator value.** A `node-local` secret is sealed per node (`sealBox`, roster `wireguardKey`) and delivered under the `sealed-secret.` namespace; `extension_node_state` is a report, not config | node opens with `openBox` | leader only |
| Per environment | **none.** The subset removes `appliesTo`/`binding`/`defaultFrom`, and install config is one flat platform-wide form | — | — |
| Per contribution instance | the owning core table: `notification_channels.target` + `config` (sealed target, per channel), middleware definitions/chains, panel query params | those screens | those screens |

Per-environment extension config is a deliberate Phase 1–3 ceiling, not an omission. The honest
workaround is a contribution that is itself scoped (`scopes: ['project']` on a channel kind); if a
real need appears, it is a 20/21 settings-scope change, not an extension manifest field.

`config_version` is bumped on every successful configure. An in-flight job's claim records the
extension version, not the config version; a contribution that reads config per call (channels)
sees the latest, and the UI says so in §2.5.

---

## 4. Failure surfaces

### 4.1 Delivery attempts

One row per attempt, keyed `(event_id, channel_id)`:

```
notification_deliveries: status delivered|failed|suppressed, status_code, error, created_at
```

| UI element | Contract |
|---|---|
| Channel list “Last attempt” | the newest row for the channel; `delivered`→live, `failed`→fault, `suppressed`→idle “Suppressed” (not a failure: quiet hours/dedupe are working) |
| Install detail → channel contribution | same rows filtered to the channels whose `kind` is this install's contribution |
| “Send test” result | the row `testChannel` just wrote, returned with the outcome, so a reload shows the same thing |
| Never | the target or token in any row, error, or digest of a failing attempt (23a §1.6) |

A `failed` row's error names the extension exactly once and keeps the upstream answer:
`deployer.ntfy: ntfy answered 401 (access token rejected)`.

### 4.2 Hook failures

Every hook invocation writes an `extension_events` row `kind:'dispatch'` with metadata
`{ stage, hookId, mode, deploymentId, outcome }`; a `blocking` failure also fails the deployment
with `ExtensionFailed` and a `deployment_logs` row carrying `metadata.extensionId`,
`metadata.extensionVersion`, `metadata.hookId`.

| Stage | Where it is invoked | Failure surface |
|---|---|---|
| `before_build` / `after_build` | around `resolveContainerImageWithPolicy` (23 §6.3) | deployment fails naming the hook; events row |
| `before_release` / `after_release` | deployment service `completeQueueJob` | same; `observe` records only |
| `on_failure` | failure transition | a failure here is recorded, never replaces the original failure |

`observe` failures are visible but do not colour the deployment: the deployment’s own row keeps
its result, and the “Extension activity” tab shows the hook row. The distinction prevents
“every deploy is red because a notification hook is down”.

### 4.3 Breaker state

The breaker is per `(extension, action)` with an error-rate floor (H8), not per extension and not
a single failure. Defaults: 5 failures within 5 minutes **and** an error rate above the floor;
state is persisted in `extension_events` + the install row, so a restart cannot forget a bad
extension.

Actions are the executable surfaces: a channel's `send`, a builder's `build`, a runner's `run`,
a hook's `invoke:<hookId>`, a provider's `credential`. The detail page renders them:

| Breaker | UI | Recovery |
|---|---|---|
| closed | not shown | — |
| open | `InlineAlert tone="danger"`: “`send` is paused: 12 failures in 5 min (40%). Notifications are not being delivered.” | **Re-enable**: `setEnabled(false)` then `setEnabled(true)` — explicit and recorded; no new procedure |
| half-open (worker health probe) | `StatusMark tone="motion" word="Recovering"` | a successful health probe closes it automatically (23 §4.4) |

A recovery is one row in `extension_events` with `severity:'info'` and the actor. An operator who
re-enables without reading the last failure is choosing that; the dialog shows the last three
errors and does not bury them.

### 4.4 `extensionId` attribution in inbox and attention rows

`attentionKindSchema` gains `'extension'`; `attentionItemSchema` gains
`extensionId: z.string().nullable()` (additive). `deriveAttentionItems` emits:

| Row | `kind` | `severity` | `owner.capability` | `href` | `id` / `fingerprint` |
|---|---|---|---|---|---|
| degraded install | `extension` | `action` | `settings:manage` | `/settings/extensions/<extensionId>` | `extension:<id>:degraded` / evidence = last event id |
| failed blocking hook | `extension` | `action` | `service:deploy` | `/releases/<deploymentId>` | `extension:<id>:hook:<hookId>:<deploymentId>` / deployment id |
| revoked installed version | `extension` | `blocking` | `settings:manage` | `/settings/extensions/<extensionId>` | `extension:<id>:revoked:<version>` / revocation timestamp |

`blocking` is used only for revocation because it stops all work of that kind and cannot be
cleared by the affected operator without a version decision; a degraded builder is `action`.
Blocking = the platform is down or a decision expires (attention contract), and a revoked
contribution satisfies “work is stopped until a decision”.

The inbox row shows the extension id and the failing action in the title — “deployer.buildpacks
is degraded (build)” — and the detail sentence names the blocker, not the symptom.

### 4.5 Logs scoped to an extension

Two sources, two tabs, one page:

1. **Extension log** — `extensions.events` over `extension_events` for the install
   (`kind`, `severity`, `message`, `metadata`, `at`), newest first, `limit` 100 + cursor. Render
   `metadata` as a definition list with `extensionId`, `version`, `nodeId`, `action` promoted;
   the rest behind “Details”.
2. **Affected deployments** — `releases.list` gains an `extensionId` filter (BFF + input schema
   in `packages/contracts/bff/modules/releases/releases.ts`, server-side `metadata->>'extensionId' = $1`
   over `deployment_logs`/the deployment read).
   Needs a partial expression index on `(metadata->>'extensionId')` where the key exists; without
   it the tab is a full scan and must not ship.

The tab is the answer to “what did this extension break”, and it is a filter on the existing
release list, not a new log store. A release row links to the deployment; the deployment's log
viewer highlights lines whose `metadata.extensionId` matches.

### 4.6 Copy: the extension failed, not the platform

The rule: name the failing party, the version, and whether work was lost. Never “Something went
wrong”. Never blame the platform for an answer the publisher returned.

| Case | Copy |
|---|---|
| Extension answered badly | “**deployer.ntfy failed**: ntfy answered 401 (access token rejected). The notification was not sent.” |
| Extension raised | “**deployer.buildpacks failed**: pack exited 1. The build stopped; no image was pushed.” |
| Kind absent because disabled/degraded | “**deployer.ntfy is disabled**, so this channel cannot send. No other channel was tried.” (the no-fallback rule) |
| Node behind | “**deployer.buildpacks 1.3.0 is not on node-b** (it reports 1.2.0). New builds that could land there are refused.” |
| Breaker | “**deployer.ntfy is paused after 12 failed sends.** This channel was not called.” |
| Revoked | “**deployer.ntfy 1.3.0 was revoked** by the publisher: `<reason>`. Nothing new will start.” |
| Platform failed, extension fine | “**The platform could not record the delivery** (database unreachable). deployer.ntfy was not called.” |
| Platform failed mid-build | “**The build worker lost its node connection** before deployer.buildpacks returned. The build may have progressed.” |
| Manifest refused | “**Install refused**: unknown signer (`acme-key-2`). The manifest is not trusted on this platform.” |

Two mechanical rules make this hold: `ExtensionFailed` carries `{extensionId, version, kind,
cause}` and its `cause` is the publisher's message untouched; a platform failure never wraps
itself in `ExtensionFailed`. The BFF renders both through one component that picks the subject
from the error tag, not from prose.

---

## 5. Upgrade and revocation

### 5.1 Approval by a different actor

An upgrade whose `access` is not a subset of the install's granted set needs a fresh approval
(H10), recorded through the existing `access_requests` flow — not a new table.

```
granted = { grantedPermissions, grantedEgress }
target  = { access.permissions, access.egress }
escalation = target − granted        // permissions added, hosts added
```

| Case | Behaviour |
|---|---|
| no escalation | `extensions.installs.upgrade` proceeds (still needs the caller to hold `settings:manage`) |
| escalation, no approval | refused `escalation-needs-approval`; the response carries the diff and the approval ids |
| escalation, approval by **another** actor holding every added permission | proceeds; `approveEscalation` is only a confirmation that the approval exists, not the approval itself |
| `approveEscalation: true` by the requesting actor | refused `self-approval` — even a platform admin cannot self-approve (H10) |
| approval later revoked/expired | a subsequent upgrade refuses; an already-upgraded install keeps the grants it wrote (downgrade is an operator action) |

UI: the Update sheet's first block is the diff, one row per permission (`service:deploy` →
“Deploy services”) with `Adds` / `Removes`, plus egress host additions. If approval is required,
the `FormSheet` shows “Needs approval by another operator”, a “Request approval” action, and the
submit stays disabled with that reason. The approver acts in the inbox (`kind:'approval'`), the
existing surface; nothing new to build.

Removed permissions in a downgrade are shown but do not require approval: narrowing is always
allowed.

`escalation-needs-approval` and `self-approval` are refusals this document adds in the 23a §0.2
sense — fail-closed extensions of the existing rule, not new permissions, roles, or manifest
fields. The CLI prints them verbatim like every other `ExtensionRefused` reason.

### 5.2 Staged rollout across nodes

Only the leader computes desired state (`ControlPlaneLeaderService`); the node pulls
(`extensions.desired` → verify → materialize → `extensions.report`). One upgrade:

1. Verify target (schema, digest, signature, compat, publisher, not revoked).
2. Write an `extension_events` `lifecycle` row: `upgrade.staged {from, to}`.
3. Set the row `upgrading`, publish a new desired revision with the target.
4. Track reports. The view shows “3 of 4 nodes on 1.3.0”; a node that fails keeps the new version
   from activating anywhere.
5. When every required node reports the target, flip the registries **atomically**, write the
   install `version`, `enabled` (or `degraded` if the initial health probe fails), and the
   `upgrade.activated` event.
6. If the bound expires: keep the old version active, write `upgrade.aborted` with the blocked
   nodes, restore the previous desired revision, and re-render `degraded` so the reason is on
   screen before anyone deploys.

Two versions never serve new work at once; the old bundle stays on disk until the cutover is
complete, and the new one is removed on abort.

### 5.3 Rollback

Rollback is the same staged mutation with `version = previous`. No separate endpoint, no separate
state, no separate UI path — the button is “Roll back to 1.2.0” on a failed/degraded/upgrading
install, and it calls `extensions.installs.upgrade {version: '1.2.0'}`.

- A rollback to a **revoked** version is refused (`revoked`); the operator must choose another
  version.
- A rollback across an escalation boundary does not re-ask: reverting to the previous (already
  granted) permission set is narrowing, which is always allowed. It records the grant narrowing.
- The previous version is offered only if `extension_versions` still has it and it is not revoked.
  A catalog that has dropped the row cannot be rolled back to by version string; the UI says
  “1.2.0 is no longer in the catalog on this platform.”

### 5.4 In-flight releases

| Moment | Behaviour |
|---|---|
| release R claims 1.2.0 | R is pinned; the claim names the version |
| upgrade activates 1.3.0 | R finishes on 1.2.0; new releases claim 1.3.0 |
| rollback activates 1.2.0 while R2 (1.3.0) runs | R2 finishes on 1.3.0 |
| revoke 1.3.0 while R3 (1.3.0) runs | R3 finishes; a new release is refused naming the revocation |
| disable while R4 runs | R4 finishes; a new release resolves the disabled install and fails |
| uninstall | waits for claims to drain, then deletes artifacts (§2.5) |

This is the whole reason 23 §4.3 records `{extensionId, version}` on the claim. The UI states it
in one sentence on the upgrade sheet, because an operator mid-rollout will ask.

### 5.5 Revocation

`extension_versions.revoked_at` + `revoked_reason` are the fact. The sweep:

1. Convergence stops offering the version (`extensions.desired` excludes it).
2. Every install pinned to it is set `disabled` (writer: fleet; one event `supply-chain`).
3. Attention row `blocking` (§4.4).
4. New work refuses with the reason; in-flight work finishes.

UI: a red `InlineAlert` at the top of the detail page, the version row struck with
`StatusMark tone="fault" word="Revoked"`, and the only actions that remain are **Enable a
non-revoked version** (an upgrade, still stage-gated) and **Uninstall**. Revoking is an operator
decision behind `DecisionDialog level="consequence"` naming the version and the blast radius:
“Revoke deployer.ntfy 1.3.0 on this platform. 2 installs will be disabled and 3 channels will
stop delivering until a non-revoked version is enabled.”

Publisher-side revocation (Phase 3) arrives through the mirror/marketplace sync and produces the
same row; the platform never trusts the mirror's word without re-reading the signed index.

---

## 6. Maintainer view

### 6.1 Publishing a bundle: CLI first

One tool, `deployer-ext`, owned by `packages/extensions` (23 §9 Phase 2 item 1). It is a plain CLI
over the same `packages/extensions` functions; the dashboard never builds or signs.

```
deployer-ext init <id>                       # manifest skeleton, catalog/<id>.json
deployer-ext build                           # tar, digest, entrypoint rules (bundle.ts)
deployer-ext sign --key <pem> --key-id <id>  # ed25519 over canonicalJson(manifest)
deployer-ext verify [--platform <version>]   # schema, compat, digest, signature, size, pins
deployer-ext publish --mirror <label|url>    # write index/manifests/bundles, then sync
deployer-ext status <id>[@<version>]         # review pipeline state (Phase 3)
deployer-ext revoke <id>@<version> --reason  # publisher revocation request (Phase 3)
deployer-ext log <digest>                    # transparency inclusion + root (Phase 3)
```

`verify` is the whole 23 §5.3 table in one command and exits non-zero on the first refusal with
the reason verbatim: `schema`, `incompatible-platform`, `incompatible-protocol`,
`digest-mismatch`, `unknown-signer`, `bad-signature`, `publisher-mismatch`, `revoked`,
`unknown-permission`, `payload`, `vulnerable-image`, `egress-too-wide`. Building without `verify`
is possible; publishing without it is not (`publish` runs it and refuses).

Bundle rules it enforces: digest-pinned worker image, bundle ≤ 32 MiB, digest matches the tar,
entrypoint names a module in the image for `in-process` and a file in the bundle for `worker`
(23 §3.1, 23a §6).

Publish into an air-gapped mirror is a file operation:
`{base}/index.json`, `{base}/manifests/<id>/<version>.json`, `{base}/bundles/<digest>.tar`
(23 §7.4), then `extensions.mirrors.sync` (or the CLI's `publish --mirror <label>` which calls it).
Nothing is served from the CLI process.

### 6.2 Review pipeline status

Phase 3's hosted catalog implements the same mirror contract with accounts and review. The
pipeline is a sequence, and the UI/CLI shows the *first* failing step:

| State | Meaning | Who fixes |
|---|---|---|
| `draft` | uploaded, not submitted | publisher |
| `unsigned` | no signature | publisher |
| `schema-failed` | manifest lint, unknown kind, unknown procedure | publisher |
| `digest-mismatch` | signature/digest disagree | publisher |
| `scanning` | image/bundle scan in progress (reuses `docker-image-scanner`) | — |
| `scan-failed` | CVEs above the threshold | publisher |
| `in-review` | human review queue | reviewer |
| `published` | in `index.json`, synced | — |
| `rejected` | with a reason | publisher |
| `revoked` | was published, pulled | publisher or platform operator |

`deployer-ext status --json` returns the state, the failing step's message, and the digest, so CI
can gate on it. There is no “force publish”.

### 6.3 Transparency log

Append-only, verifiable inclusion for every published digest and every revocation:

```json
{ "index": 4127, "digest": "sha256:…", "treeSize": 4128, "rootHash": "…",
  "inclusionProof": ["…"], "loggedAt": "2026-11-28T09:14:02Z" }
```

| Read | Where |
|---|---|
| `GET /extensions/transparency/{digest}` | the log entry + proof |
| the current signed root | served beside `index.json`; cached with the mirror row |

The install sheet shows the log index and “included in root `<short>`” **only** when the proof
verifies against the root published by the platform's configured trust source (M8). Otherwise it
says “no inclusion proof” — a marketplace badge is not evidence.

### 6.4 Minimal UI

One read-mostly page, Phase 3, under `Settings → Extensions → Publisher` (a tab, not a route):
a `DataTable` of the publisher's extensions × versions with `StatusMark` for review state, digest
(copyable, monospace, wrapped), `publishedAt`, and one row action: **Revoke** (`DecisionDialog
level="consequence"`, typed version). No upload, no signing, no editing in the UI: those are CLI
operations with a key on disk, and a browser is the wrong place to hold one.

Phase 1–2 has no publisher UI at all. The bundled catalog is maintained in
`packages/extensions/catalog/*.json` and seeded at boot; the only maintainer surface is the repo.

---

## 7. Security UX

### 7.1 Permission escalation warnings

Escalation is shown as a diff, never as a wall of permission strings:

```
deployer.buildpacks 1.0.0 → 1.1.0
  Adds      service:deploy          Deploy services
  Adds      project:write           Change project settings
  Egress    + ghcr.io:443
  Secrets   token (unchanged)
```

- Each permission row carries the catalogue's label from `PERMISSIONS`, not only the raw id.
- The warning is `InlineAlert tone="warn"` above the diff: “This version asks for more than the
  install was granted. Another operator must approve it.” (danger if the added permission is one
  the *viewer* does not hold, because they cannot even assess it.)
- Submit is disabled with the reason until the approval exists, and the approval state is read
  from the approval flow, not from the client's copy of the diff.
- Removals are listed but never require approval.

### 7.2 Egress allowlist editor

Two lists, one read-only, one editable, in the config sheet's “Network access” section:

| List | Editable | Meaning |
|---|---|---|
| `manifest.access.egress` | no | the publisher's declaration; what the extension may ever reach |
| `install.grantedEgress` | yes, **narrow only** | what this platform allows; defaults to the declaration at install |

Editor rules: `host[:port]`, at most one wildcard label (`*.example.com`, never `*` or
`**.example.com`), validated with the manifest's regex and then checked for subset membership.
Removing a host is allowed and takes effect on the next call (`ssrf.ts` still runs at send time).
Adding a host outside the declaration is refused `egress-not-declared` with the declaration
printed beside the input, so the operator can see it is a publisher change, not a typo.

Copy for `in-process`: “`in-process` code runs inside the platform. This list is a declaration and
an install-time check; it is not a network sandbox.” That sentence exists because 23 §4.1 says so,
and hiding it would be the dishonest part.

### 7.3 Secret presence only

Covered in §3.2. The security invariants the UI must not break:

- No `value` in any read model, error, log line, event `metadata`, or desired payload.
- `maskedHint` is the last four characters; it is not a hash and not a prefix.
- A per-node secret is shown as “Sealed for 4 nodes”, with node names, never a value.
- Pasting a secret into a non-secret field triggers `secret_literal` *before* the write; the form
  clears the field and says why.

### 7.4 What an operator must confirm

| Action | Tier (17 §4) | Confirmation copy |
|---|---|---|
| Install (any permissions) | `consequence` in the install `FormSheet` | “Install deployer.buildpacks 1.0.0. It may deploy services and reach ghcr.io.” |
| Enable | `none` | reversible |
| Disable | `none`, unless a `blocking` hook is in flight | “Disable deployer.ntfy? Deliveries stop; the release in progress is not stopped.” |
| Upgrade, no escalation | `consequence` | “Upgrade 1.0.0 → 1.1.0 on every required node.” |
| Upgrade, escalation | `consequence` + different-actor approval | the diff block in §7.1; confirm stays disabled until approval |
| Roll back | `consequence` | “Roll back to 1.0.0. This is a staged upgrade to an older version.” |
| Revoke a version | `consequence` | names the version, installs affected, channels stopped |
| Uninstall | `typed` (the extension id) | “Uninstall deployer.ntfy? Its sealed secrets and per-node files are deleted. 3 channels keep rows until you delete them.” |
| Add a mirror trust root | `typed` (the mirror label) | “Trust key `acme-key-2` from mirror `acme`. This lets that mirror introduce signed code on this platform.” |
| Clear a secret | `consequence` | §3.2 |

Revocation is `consequence` rather than `typed`: it is recoverable by enabling a non-revoked
version, and typing a version string adds friction without preventing the mistake that matters
(revoking the wrong *version* is caught by the copy naming it, not by typing).

---

## 8. API/CLI parity

Every screen is a projection of these calls. The screen may add layout; it may not add a second
read.

| Screen / control | BFF procedure | Fleet procedure | CLI | Headless |
|---|---|---|---|---|
| Catalog list | `extensions.marketplace` | `extensions.catalog.list` | `extensions search [q]` | yes |
| Extension detail | `extensions.detail` | `extensions.catalog.get` + `.versions` | `extensions show <id>` | yes |
| Versions / compatibility | `extensions.detail` | `extensions.catalog.versions` | `extensions versions <id>` | yes (verdicts server-computed) |
| Installed list | `extensions.installed` | `extensions.installs.list` | `extensions list` | yes |
| Install | `extensions.install` | `extensions.installs.create` | `extensions install <id>[@v] --set k=v --secret k` | yes; `--secret` reads the **value from stdin**, never argv |
| Configure / verify | `extensions.configure` | `extensions.installs.configure` | `extensions configure <id> --set … --secret … [--dry-run]` | yes |
| Enable / disable | `extensions.setEnabled` | `extensions.installs.setEnabled` | `extensions enable\|disable <id>` | yes |
| Upgrade / rollback | `extensions.upgrade` | `extensions.installs.upgrade` | `extensions upgrade <id> [--to v]` | yes |
| Escalation preview | `extensions.detail` (target version) | `extensions.catalog.versions` | `extensions diff <id>@<v>` | yes — the headless equivalent of the confirm sheet |
| Approval (escalation) | `access…` (existing) | identity | `deployer approvals list\|approve` (existing surface) | yes, by a different actor |
| Health / convergence | `extensions.health` | `extensions.health` | `extensions health <id>` | yes |
| Events | `extensions.events` | `extensions.events` | `extensions logs <id> [-n 100]` | yes |
| Affected deployments | `releases.list({extensionId})` | runtime read | `deployer releases --extension <id>` | yes |
| Uninstall | `extensions.uninstall` | `extensions.installs.remove` | `extensions uninstall <id> --confirm <id>` | yes; typed confirmation becomes `--confirm` |
| Mirrors | `extensions.mirrors.*` | `extensions.mirrors.*` | `extensions mirrors list\|add\|remove\|sync` | yes |
| Contributions / shadowing | `extensions.contributions` | `extensions.contributions` | `extensions contributions [--json]` | yes |
| Panel | the procedure each block names | — | the contributed command (`cliCommands[].procedure`) | yes, gated per caller |

Rules:

- Every read has `--json` (stable keys; no column scraping). Every mutation prints the resulting
  `ExtensionInstallView`.
- Refusals print the `ExtensionRefused` reason verbatim and exit non-zero per
  `docs/architecture/11-cli-as-a-client.md`. CI greps `unknown-signer`, not prose.
- The CLI registers contributed commands from `extensions.contributions` after login and only for
  procedures in the served catalog (23 §8.2). Offline, `--help` lists core commands only; it never
  shows an extension command it cannot call.
- **Escalation cannot be self-approved from the CLI.** A headless actor that requests an approval
  prints the approval id and exits `3` (blocked-on-decision); it does not accept
  `--approve-escalation`. The flag exists only as confirmation that an approval held by someone
  else has landed, which is the same check the BFF runs.
- `deployer-ext` (§6.1) never talks to the platform API for Phase 1–2. Phase 3 publisher commands
  use the catalog service, which is a mirror with accounts; the platform's fleet still reads only
  `extension_versions`.

---

## 9. Accessibility, empty states, mobile

**Accessibility.**

- Every state is `StatusMark`: a shape and a word. Greyscale, screen reader and low-contrast all
  read the same; `motion` means work in flight only (17 §2's rule, applied here).
- One live region per page. Install/enable is a mutation with a button `aria-busy`, not a fake
  progress bar and not a looping animation. The page's `PageAnnouncer` is the only announcer.
- The per-node table has a `caption` naming the extension and pinned version, `<th scope="col">`,
  and `aria-sort` only on the sortable column. A silent node is announced as “no report”, not an
  empty cell.
- The permission diff is a definition list with text “Adds”/“Removes”, not a `+`/`−` glyph and not
  a table without headers.
- `DecisionDialog`: Cancel is first in the DOM and focused; Esc/overlay/X cancel; `pending` blocks
  every close path; a rejected confirm keeps the dialog open with `role="alert"`; the confirm
  label names the object (“Uninstall deployer.ntfy”), never “OK”.
- Focus after a mutation returns to the row that changed, not to the page top.
- Copy is the accessible name: an icon-only “More” control carries `rowActionsLabel` naming the
  row.

**Empty states** (17 §3's variants, one sentence + one action):

| Region | Empty | Copy |
|---|---|---|
| Catalog, nothing synced | `first-run` | “No catalog yet. Bundled extensions seed at boot; add a mirror to see more.” + Add mirror |
| Catalog, filtered | `filtered` | “No extensions match `q` in **Notify**.” + Clear |
| Installed, none | `first-run` | “No extensions installed. Bundled builders and channels work without one; install one to add a capability.” + Browse |
| Installed, none with scope | `zero` | “No extensions are provided by `sandbox`.” |
| Node table, declarative | n/a | “Declarative: no node convergence.” (`NotChecked`, not an empty table) |
| Node table, no work-pool nodes | `zero` | “No nodes in the work pool. A node-local extension cannot converge.” + Fleet |
| Events | `first-run` | “No events yet. Enabling an install or a failed call writes one.” |
| Channel deliveries, none | `first-run` | “No delivery attempts. Send a test.” |
| Disabled contribution in a picker | — | Absent from the options, with the reason available on the install page. Never a disabled option with no explanation. |

**Mobile** (`mobileFamily` declared at the call site; never inferred):

- Catalog defaults to cards under `md`; filters collapse into one sheet; the install form is a
  bottom `FormSheet`.
- Installed list: card per install with state, version, convergence summary; the node table is a
  list of rows with node + state + last report, error text wrapping, `hideBelow="md"` on version
  and health.
- Long identifiers (`deployer.security-headers`) wrap with `overflow-wrap:anywhere`; the copy
  control stays 44 px and does not truncate the id in a `title` only.
- The permission diff stacks per permission: label, id, state. No horizontal scroll for a security
  decision.
- Dialog tiers are unchanged; a `typed` uninstall uses the on-screen keyboard and does not shrink
  the phrase.

---

## 10. Acceptance scenarios

Each is a browser flow plus the API assertion that proves the screen did not invent the state.
Registered in `qa/cases/extensions.mjs` and `qa/cases.mjs` (23a §5.8's harness).

### 10.1 Install `deployer.ntfy` and send a test

1. `/settings/extensions?tab=market&q=ntfy` → one card, marks: **Deployer**, **Signed by deployer
   · key `deployer-first-party`**, **Bundled**.
2. Open → versions table has `1.0.0` compatible; permissions show `settings:manage` *you hold*;
   egress `ntfy.sh`, `ntfy.example.com`, `*.ntfy.example.com`; secrets `serverUrl`, `token`.
3. Install sheet: `serverUrl` + `token` write-only; submit “Install deployer.ntfy 1.0.0”.
4. `GET /extensions/installs` shows one row `installed`, `version: '1.0.0'`; the form's read shows
   `token: {configured:true, maskedHint:'…a1b2'}` and no value.
5. Enable → `extension_node_state` gains one `active/healthy` row (mesh-wide) → card flips to
   `enabled`; a picker on the channel sheet now offers `deployer.ntfy`.
6. Create a channel `scope:platform`, `topic:deployer-alerts`; targets compose to
   `https://<serverUrl>/deployer-alerts`, sealed.
7. **Send test** → `notification_deliveries` has a `delivered` row with `eventType
   notification.test`; reload shows the same row as “last attempt”.
8. Assert the page and `apiGet('/extensions/installs')` + `apiGet('/notifications/channels')`
   agree; no green mark came from a source the page did not read.

### 10.2 Send a test that fails, and watch it count

1. Set `token` to a rejected value; send test.
2. The result is `statusCode 401`, error names `deployer.ntfy`; the row persists after reload.
3. The button's result says “counts toward the breaker (1 of 5)”.
4. Repeat to 5 in 5 minutes: install view becomes `degraded · failing`, breaker `send` open, the
   channel list shows identical failures for existing channels, and a new channel of the kind is
   refused naming the install.
5. Attention has exactly one `kind:'extension'` row with `extensionId: 'deployer.ntfy'` and
   `href: '/settings/extensions/deployer.ntfy'`.

### 10.3 Disable during a release

1. Install + enable `deployer.buildpacks`; start a deployment that resolves `buildpack` 1.0.0.
2. While it builds, disable the install.
3. The running build completes on 1.0.0; its log lines carry `metadata.extensionId` and
   `metadata.extensionVersion`.
4. Start another deployment that would land on that node: refused **before** the build with
   `RuntimeInvalid` naming `deployer.buildpacks`; the release row is not a generic “build failed”.
5. Builder picker shows `buildpack` disabled with the reason; the service page shows
   “unsupported (extension disabled)” for a saved `builderId`.
6. `GET /extensions/contributions` no longer lists the contribution (or lists it `shadowed` with
   a reason); the page's list and the response agree.

### 10.4 Upgrade with widened permissions

1. `1.1.0` declares `+ project:write` and `+ edge:manage`.
2. Update sheet: diff shows both additions with labels; submit disabled, “Needs approval by
   another operator”; “Request approval” creates the approval.
3. The requesting actor cannot approve: the BFF returns `self-approval` / the approval list shows
   the request without an approve control for them.
4. A second operator holding both permissions approves (inbox `kind:'approval'`).
5. Upgrade proceeds: table reads “3 of 4 nodes on 1.1.0”, then `enabled`; a release in flight on
   1.0.0 finishes on 1.0.0; the next release claims 1.1.0.
6. `deployer extensions diff deployer.buildpacks@1.1.0` prints the same additions and exits 3 when
   approval is outstanding.

### 10.5 Revoke

1. Platform operator revokes `1.1.0` with a reason.
2. `extension_versions.revoked_at` set; convergence excludes it; the install flips to `disabled`
   with view state `revoked` and a red inline alert naming the reason.
3. A deployment that would use it is refused naming the revocation; a running one finishes.
4. Attention row is `severity:'blocking'`, `extensionId` set, owner `settings:manage`.
5. “Enable non-revoked version” offers `1.0.0` only; selecting it is a normal staged upgrade and
   returns the install to `enabled`.
6. Uninstalling a revoked install is still `in-use` while a channel row references its kind.

### 10.6 Degraded node in a two-node mesh

1. Two work-pool nodes; `deployer.buildpacks` pinned `1.1.0`. Node A reports `active`, node B
   reports `stale` on `1.0.0`.
2. Install view: `degraded · converging`, “1 of 2 nodes on 1.1.0”, node table names B with
   `stale` and its last report.
3. A deployment that could land on B is refused naming `deployer.buildpacks 1.1.0` and `node-b`.
4. B reconnects, reports `active` → the install returns to `enabled` with no operator action.
5. B instead reports `failed` with `lastError` → view is `degraded · failing`; the detail page
   shows the error verbatim; attention updates its fingerprint to the new evidence.
6. Disable the install: A and B both drop the contribution; the node table shows “Removed from 2
   of 2” before the row settles to `disabled`.

### 10.7 Mirror outage keeps installs running

1. Point the catalog at a mirror, sync, install and enable a channel.
2. Stop the mirror; sync fails.
3. The catalog shows the stale banner with `lastSyncError`; the installed extent still lists
   `enabled`, the channel still delivers, and a test still writes a delivery row.
4. Install a *new* extension: refused because its version is not in the cache, with the mirror
   named. No install is disabled by the outage.

---

## 11. Open decisions

1. **Convergence bound (120 s)** is an operational constant in this document, not a manifest
   field. If a fleet with slow nodes needs more, it is a platform setting, not a per-extension
   value, or every publisher chooses a different meaning for “enabled”.
2. **Uninstall drain deadline (15 min)** is likewise this document's rule; it bounds `in-use` so
   a stuck claim cannot make removal impossible. The alternative — delete immediately — is the
   one outcome 23 §4.3 exists to prevent.
3. **`releases.list({extensionId})`** assumes the expression index ships with it. Until then
   the “Affected deployments” tab is absent, not slow.
4. **Publisher-facing endpoints** (§6) belong to the hosted catalog service, which is a mirror
   with accounts (23 §7.4). They are not fleet procedures and must not be added to
   `packages/contracts/fleet/modules/extensions/`.
5. **`extensionId` on attention rows** is additive; if the inbox later grows a generic `subject`,
   it replaces the field in one migration of the contract, not two shapes.

## See also

- [23 — Plugin platform](./23-plugin-platform.md) — manifest, convergence, storage, procedures.
- [23a — Extension examples](./23a-extension-examples.md) — the five reference manifests and their
  failure presentations.
- [24 — Extensibility program](./24-extensibility-program.md) §24.7 — H7/H8/H10, M7/M8.
- [17 — Console contracts](./17-console-contracts.md) — URL state, table, frame, dialogs,
  capability gates, the denial list.
- [16 — Web data](./16-web-data.md) — loader, PPR holes, the fallback rule.
- [11 — CLI as a client](./11-cli-as-a-client.md) — exit codes and the plain-client rule.
- [Access requirements](./access-requirements.md) — permissions are code, roles are data.
- [Secrets lifecycle](./secrets-lifecycle.md) — rotation and per-node re-sealing.
