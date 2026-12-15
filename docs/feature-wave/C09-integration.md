# C09 integration — public status page, ChatOps, OIDC workload identity

Branch `rewrite-v3`, base HEAD `c8115fd04`. Schema package is `packages/schema`
(`@deployer/schema`); only new paths/imports are used. Nothing in this bundle was
committed by the C09 manager/workers. Forbidden trees untouched
(`packages/mesh/**`, `packages/effect/unix/**`, `packages/runtime-sdk/**`,
`packages/contracts/runtime-app/**`, `apps/examples/**`, `docs/audit-2026-12-13/**`).
Docker was down: migrations were never applied to a database and all
provider/JWKS/SMTP/webhook behaviour is proven with fakes/mocks only.

## 1. Schema snippets — APPLIED by primary (recorded, not pending)

Verified on disk by the C09 manager (`grep`):

- `packages/schema/src/global/platform/index.ts:4` — `export * from './chatops-connection'`
- `packages/schema/src/global/platform/index.ts:32` — `export * from './status-page'`
- `packages/schema/src/global/platform/index.ts:34` — `export * from './workload-identity'`
- `packages/schema/src/ownership/table-ownership.ts:410-417` —
  `status_pages`, `status_page_components`, `status_page_incidents`,
  `status_page_incident_updates`, `status_page_subscribers`,
  `status_page_deliveries`, `chatops_connections`, `chatops_invocations` = `bff`
- `packages/schema/src/ownership/table-ownership.ts:133` —
  `oidc_workload_identities: 'identity'`

`packages/schema/package.json` explicit exports are **optional**: the `"./*"`
wildcard already resolves `@deployer/schema/global/platform/<file>` (Worker A
verified build outputs on disk; `feature-flag`/`git-provider-connection`
precedent). No snippet needed unless the integrator wants explicit entries.

### ⚠️ Ownership-claim discrepancy (explicit — primary to adjust)

Worker B's actual writers **differ for `oidc_workload_identities`**:

| Table                          | Applied claim | Actual writer (file evidence)                                                                                                                                                                                                                                                            |
| ------------------------------ | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status_pages`                 | `bff`         | BFF `status-page-store.repository.ts` (`ensurePageForRoot`) ✓                                                                                                                                                                                                                            |
| `status_page_components`       | `bff`         | **Nobody yet** — BFF reads only (`findPublishedBySlug`); no writer in this bundle                                                                                                                                                                                                        |
| `status_page_incidents`        | `bff`         | BFF store `createIncident` ✓                                                                                                                                                                                                                                                             |
| `status_page_incident_updates` | `bff`         | BFF store `addIncidentUpdate` ✓                                                                                                                                                                                                                                                          |
| `status_page_subscribers`      | `bff`         | BFF store `createSubscriber`/`setSubscriberStatus` ✓                                                                                                                                                                                                                                     |
| `status_page_deliveries`       | `bff`         | BFF store `recordDelivery` ✓                                                                                                                                                                                                                                                             |
| `chatops_connections`          | `bff`         | BFF `chatops.repository.ts` `createConnection`/`updateConnection` ✓                                                                                                                                                                                                                      |
| `chatops_invocations`          | `bff`         | BFF `chatops.repository.ts` `insertInvocation`/`updateInvocation` ✓                                                                                                                                                                                                                      |
| `oidc_workload_identities`     | `identity`    | **BFF** — module lives in `apps/api/tier/bff/src/modules/workload-identity/`; `workload-identity.repository.ts` writes registrations, `last_exchanged_at`, revocations. Conflicts with the claim and with the schema docblock (`workload-identity.ts` "owned by identity: sole writer"). |

Action for primary: either move the claim to `bff` (or a shared claim with a

> 40-char reason), or relocate the module to the identity tier. The port shape is
> tier-neutral (Worker B report). Also assign a writer for curated
> `status_page_components` rows if the dashboard is to edit them (currently no UI
> writes them; Worker C did not build a components editor).

## 2. Migrations (0173–0175)

Hand-written, idempotent SQL (`CREATE TABLE/INDEX IF NOT EXISTS`,
`--> statement-breakpoint`), TS↔SQL column parity checked by Worker A
(60/60, 32/32, 20/20 columns in order). Never generated with
`db:global:generate` (would mint a rejected journal layout).

| Dir                                                                                            | Tables                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/schema/migrations/global/20261213130000_0173_status_pages/migration.sql`             | `status_pages`, `status_page_components`, `status_page_incidents`, `status_page_incident_updates`, `status_page_subscribers`, `status_page_deliveries` |
| `packages/schema/migrations/global/20261213131000_0174_chatops_connections/migration.sql`      | `chatops_connections`, `chatops_invocations`                                                                                                           |
| `packages/schema/migrations/global/20261213132000_0175_oidc_workload_identities/migration.sql` | `oidc_workload_identities`                                                                                                                             |

Schema TS: `packages/schema/src/global/platform/{status-page,chatops-connection,workload-identity}.ts`.
Conventions: `uuid … defaultRandom()` PKs, `organization_id text NOT NULL`
plain (tenant boundary; no `workspace_id` convention exists in this repo),
status vocabularies as `text` + `CHECK` (no new enums), `row_version` on
human-edited docs, sealed ChatOps secrets via `encryptedText`, subscribers store
SHA-256 token hashes only (`unsubscribe_token_hash` unique). `status_pages.root_group_id`
is a real FK → `groups(id)` cascade (verified export in `../project/group.ts`).
No `apikey` change: scoped tokens reuse the live Better Auth `apikey` table
(already platform/project/environment scope, permissions, rotation lineage,
expiry, `lastRequest`); `oidc_workload_identities` is the federation binding.

Caveat: 0173–0175 sort between already-present 0170–0172/0176–0178 by design
(shared timestamps, slot digits break ties). On a database where 0176–0178
already applied, verify migrator `created_at` semantics at integration time.

## 3. Pending shared snippets (integrator only — in stated order)

**Primary applied 2026-12-13:** §3.1 contracts barrel + `build:types`, §3.2 BFF
module registration, §3.3 raw-body retention (JSON headers + urlencoded Slack
verify), §3.4 integrations ChatOps tab, §3.5 settings-areas workload-identity
entry, §3.6 nav deep links, §3.7 i18n deep keys. Ownership discrepancy (§1)
resolved: `oidc_workload_identities` claim moved `identity` → `bff` (BFF
repository is the writer; schema docblock corrected). Also fixed by primary:
params-only body declarations on `connectionDisable`/`workloadIdentityRevoke`
contracts, dashboard hook select generics + create-input null fields.
Verified: schema specs 17/17, BFF scoped clean, dashboard scoped clean
(337 files), access-requirements audit PASS, BFF full check 936 files green.

### 3.1 Contracts barrel — `packages/contracts/bff/index.ts`

```ts
import { chatopsContract } from './modules/chatops'
import { workloadIdentityContract } from './modules/workload-identity'
// BffContractShape:
chatops: typeof chatopsContract,
workloadIdentity: typeof workloadIdentityContract,
// oc.router({...}):
chatops: chatopsContract,
workloadIdentity: workloadIdentityContract,
// re-exports:
export * from './modules/chatops'
export * from './modules/workload-identity'
```

Then rebuild contract types (dashboard consumes built `.d.ts`):
`cd packages/contracts/bff && bun run build:types` (or the package's build
script). Until this lands, dashboard `domains/chatops/hooks.ts` and
`domains/workload-identity/hooks.ts` report TS2339 on the namespaces (Worker C
blocker B-1/B-2). Status-page additions need no barrel change (existing router
extended in place: `confirmSubscription`, `incidentsList`, `incidentCreate`,
`incidentUpdateCreate`, `subscribe`, `unsubscribe`).

### 3.2 BFF app module — `apps/api/tier/bff/src/bff.module.ts`

```ts
import { ChatopsModule } from './modules/chatops/chatops.module'
import { WorkloadIdentityModule } from './modules/workload-identity/workload-identity.module'
// imports array, next to StatusPageModule:
ChatopsModule,
WorkloadIdentityModule,
```

`StatusPageModule` is already registered. **Do not mount ChatOps until 3.3 lands**
(without raw-body retention, Slack/Discord verification fails closed with 400).

### 3.3 Raw-body retention — `apps/api/shared/src/core/modules/auth/middlewares/middlewares.ts`

Existing JSON `verify` (lines ~28–43, already retaining `x-hub-signature*`,
`x-gitea-signature`, `x-forgejo-signature`, `stripe-signature`) — add:

```ts
req.headers['x-slack-signature'] !== undefined ||        // Slack v0: HMAC over `v0:${ts}:${rawBody}`
req.headers['x-signature-ed25519'] !== undefined ||      // Discord Ed25519 over `${ts}${rawBody}`
req.headers['x-signature-timestamp'] !== undefined ||    // Discord replay window
```

And give the urlencoded parser a `verify` hook (Slack slash commands are
`application/x-www-form-urlencoded`; today it retains nothing):

```ts
express.urlencoded({
    verify: (req, _res, buf) => {
        if (req.headers['x-slack-signature'] !== undefined)
            (req as { rawBody?: Buffer }).rawBody = buf
    },
})
```

Teams needs no raw-body entry (Bot Framework JWT in `Authorization`, verified
against its JWKS by Worker B's port).

### 3.4 Dashboard — integrations tab (`src/app/(app)/settings/integrations/layout.tsx`)

```ts
{ href: '/settings/integrations/chatops', label: 'ChatOps' },
```

### 3.5 Dashboard — settings area (`src/app/(app)/settings/settings-areas.ts`)

```ts
{
    href: '/settings/workload-identity',
    title: 'Workload identity',
    description: 'Federated OIDC identities workloads exchange for a capped platform token.',
    icon: Fingerprint,
    group: 'platform',
},
```

(ChatOps needs no settings-area entry — it lives under Integrations.)

### 3.6 Dashboard — nav deep links (`src/lib/nav.ts`, check existing lucide imports)

```ts
{
    groupKey: 'deep.group.settings',
    href: '/settings/integrations/chatops',
    labelKey: 'deep.chatops',
    icon: MessageSquare,
    keywords: ['slack', 'discord', 'teams', 'chatops', 'commands'],
},
{
    groupKey: 'deep.group.settings',
    href: '/settings/workload-identity',
    labelKey: 'deep.workloadIdentity',
    icon: Fingerprint,
    keywords: ['oidc', 'federation', 'workload', 'exchange', 'jwt'],
},
```

### 3.7 Dashboard — i18n (`src/i18n/messages/en.ts` ~line 131; `de.ts` mirrors)

```ts
// en.ts
'deep.chatops': 'ChatOps',
'deep.workloadIdentity': 'Workload identity',
// de.ts
'deep.chatops': 'ChatOps',
'deep.workloadIdentity': 'Workload-Identität',
```

No orpc-registry snippet: `src/lib/orpc/app-contract.ts` re-exports
`bffContract`; namespaces appear automatically after 3.1.

### 3.8 Dashboard auth gate — NO edit (decision, with evidence)

There is no `src/middleware.ts`/`src/proxy.ts`. The gate is the client
`AuthGate` (`apps/dashboard/src/components/shell/auth-gate.tsx`) mounted only by
`src/app/(app)/layout.tsx`. Public status routes live **outside** `(app)` under
`src/app/status/` (existing `[slug]`, plus C09's `confirm/`, `unsubscribe/`,
bare `/status`), under the gateless root layout, reading via server-side
`readPublicStatusPage` with no session. Editing `auth-gate.tsx` to add a
pathname allowlist would be unsafe (client-stateful three-verdict logic) and
unnecessary. The bundle's "one owned exception" was therefore **not used**.

## 4. What landed (by worker)

**Worker A — schema** (6 new files, §2): 3 schema TS files + 3 migrations.
`bun run build` regenerated `packages/schema/dist/` (artifact only; the three
new subpaths resolve via the wildcard).

**Worker B — contracts + BFF** (no dashboard/schema/barrel edits):

- `packages/contracts/bff/modules/status-page.ts` extended;
  `chatops.ts`, `workload-identity.ts` new.
- Status-page BFF (`apps/api/tier/bff/src/modules/status-page/**`): canonical
  `status_pages` row wins with legacy `group_settings` fallback; org-wide
  component defect fixed (root subtree; curated components when rows exist);
  `validate` slug oracle closed (caller-tree check + canonical reservation);
  `invalidate` uses stored settings; persisted incidents/updates (tree-verified
  writes); subscribe → pending with SHA-256-hashed tokens, 48h confirm expiry;
  confirm/unsubscribe single generic refusal; email via shared SMTP port;
  SSRF-guarded webhook client reusing shared `assertSafeNotificationUrl`
  (https-only, no credentials, private/loopback/link-local/metadata refused,
  injectable resolver, `redirect:'manual'` + 3xx refusal, timeout, capped
  reads, HMAC `timestamp.body`); every attempt in `status_page_deliveries`.
  Public payload still carries no ids/hosts/secrets; unknown health is
  `not-checked`/`unknown`, never green.
- ChatOps BFF (`.../modules/chatops/**`, new): plain Nest inbound controllers
  reading `req.rawBody` (signature is the auth, billing-webhook precedent —
  hence no `@Implement` findings and no ledger growth); Slack v0 HMAC / Discord
  Ed25519 (300s windows, timing-safe) / Teams RS256-JWKS verifiers over the
  exact raw body; parsers for Slack form+JSON, Discord interaction, Teams
  activity; one grammar `status|deploy|rollback|approve`; typed
  `not_configured` (connection/secret missing) / `unauthorized` (bad signature,
  unmapped external user) / `refused` (downstream); idempotency on
  `(connection, provider_event_id)` — duplicates return the stored result with
  zero re-executions; invocation row + platform audit per call; dispatch only
  via a port narrowed to BFF `ReleasesService.trigger/rollback/approve/get`
  (never the system-actor-less runtime path, never identity-tier approval
  `decide`); admin CRUD + invocation list with write-only secrets.
- Workload identity BFF (`.../modules/workload-identity/**`, new): admin CRUD
  with hierarchy ceiling (`refuseRoleGrant`; admin↮admin spec-proven); public
  exchange with OIDC discovery + JWKS cache (document issuer must match asked
  issuer), kid selection, RS256 verify via `createPublicKey` from JWK
  (real RSA keypair signed in-spec), iss/aud/sub/exp/nbf validated against the
  row, distinct internal refusal kinds, scope-beyond-grant refused,
  `last_exchanged_at` stamped, TTL `min(max_ttl_seconds, 3600)`. Scoped-token
  audit: existing access/api-key flow already exposes project/environment
  scope, expiry, rotation, `lastUsedAt`, identity-enforced ceiling — no access
  edits needed or made (dashboard keys page likewise needed no edit).

**Worker C — dashboard** (`apps/dashboard/**` only; no auth-gate/nav/i18n edits):
public subscribe form + incident-updates timeline on `[slug]`; new
`status/confirm`, `status/unsubscribe` (token spent once, never rendered,
noindex) and bare `/status`; settings incidents + subscribers panels;
`settings/integrations/chatops` (connections + invocations, gated
`useCan('settings:manage')`); `settings/workload-identity` (CRUD + revoke);
domain hooks/models under `src/domains/{status-page,chatops,workload-identity}`.
C reconciled to B's real procedure names (table in its report).

## 5. Validation (exact, sequential — one workspace at a time)

| Command                                                                                                        | Result                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worker A: `bun fmt <3 schema files>`; python TS↔SQL parity                                                     | formatted; 60/60, 32/32, 20/20 columns match, 0 unmatched index/check names                                                                                                                                                                                                                                                                                                   |
| Worker A: `cd packages/schema && bun check --no-script`                                                        | ✓ no type errors (160 files)                                                                                                                                                                                                                                                                                                                                                  |
| Worker A: `bun --bun vitest run src/__tests__/global-migrations.spec.ts src/ownership/table-ownership.spec.ts` | ✓ 17/17 (at that time vacuous for ownership — barrels unapplied)                                                                                                                                                                                                                                                                                                              |
| Worker A: `cd packages/schema && bun run build`                                                                | ✓ 148 files → dist; new subpaths + migrations verified in dist                                                                                                                                                                                                                                                                                                                |
| **Manager re-run (post-barrel):** schema targeted vitest                                                       | ✓ **17/17** (now non-vacuous: applied ownership claims exercised)                                                                                                                                                                                                                                                                                                             |
| **Manager re-run (post-barrel):** `cd packages/schema && bun check --no-script`                                | ✓ **no type errors (160 files)**                                                                                                                                                                                                                                                                                                                                              |
| Worker B: `cd packages/contracts/bff && bun check --no-script`                                                 | ✓ no type errors (93 files)                                                                                                                                                                                                                                                                                                                                                   |
| Worker B: BFF targeted vitest (3 new specs + 4 pre-existing status specs + `authz-declarations.spec.ts`)       | ✓ **8 files, 64 tests** (RSA/Ed25519 generated in-spec; no network/Docker)                                                                                                                                                                                                                                                                                                    |
| Worker B: `bun check src/modules/status-page src/modules/chatops src/modules/workload-identity` (in BFF)       | ✓ scoped dirs clean (275 files); full-workspace check: 59 errors in 23 unrelated parallel-tree files, 0 in C09 files                                                                                                                                                                                                                                                          |
| Worker B/C: `bun fmt` on touched files                                                                         | ✓ formatted, specs re-run green                                                                                                                                                                                                                                                                                                                                               |
| Worker C: `bun --bun vitest run src/domains/status-page/model.spec.ts`                                         | ✓ 11/11                                                                                                                                                                                                                                                                                                                                                                       |
| Worker C: dashboard `bun check --no-script`                                                                    | ✗ expected until §3.1 + contracts `build:types`: TS2339 `orpc.chatops`/`orpc.workloadIdentity` in exactly C's two hook files; full-tree errors dominated by unrelated in-flight workers                                                                                                                                                                                       |
| **Manager: `bun run check:access-requirements` (root)**                                                        | ✗ exit 1, **sole missing = unrelated** `apps/api/tier/runtime/src/modules/schedules/controllers/schedule.controller.ts:119 validate()`; 201 controllers / 1741 procedures, 1691 declared, 0 ambiguous; C09's 18 procedures (status-page 13, chatops admin 5, workload 5) each declared exactly once; **legacy ledger unchanged (5 controllers / 49 procedures), `stale: []`** |

## 6. Degraded paths / known gaps (honest list)

1. **Sub-day token expiry floor:** identity `apiKey.create` contract floors
   `expiresInDays ≥ 1`, so a minted Better Auth key may live up to a day while
   the exchange answer promises ≤1h. Closing needs sub-day expiry in the
   identity contract (outside Worker B ownership); the mint port already
   carries `ttlSeconds`.
2. **ChatOps dispatch carries no user session:** real runtime calls forward no
   caller credentials and refuse `unauthorized` downstream until a service-actor
   credential path exists — by design, never bypassed.
3. **No subscribers-list procedure:** dashboard panel renders an honest
   "cannot be listed yet" notice (row shape kept in the model for later).
4. **No writer for `status_page_components`:** curated components are read-only
   in this bundle; a canonical page with no curated rows and no legacy settings
   renders `no-services`.
5. **Confirmation links are path-only:** no public origin is available in the
   oRPC handler; integrator should pass the public base URL.
6. **Migrations unapplied:** Docker down; first real apply is integration risk
   (see §2 caveat). Provider/JWKS/SMTP/webhook paths are mock-proven only.
7. **ChatOps module not mounted** until §3.2 + §3.3 land (§3.3 first).

## 7. Commit plan (for primary — nothing committed by C09 workers/manager)

1. `feat(schema): C09 status pages, chatops connections, OIDC workload identities (0173-0175)`
   — 3 schema TS + 3 migrations (+ already-applied barrel/ownership; adjust
   `oidc_workload_identities` claim per §1 first).
2. `feat(bff): C09 status subscriptions/incident updates, ChatOps, OIDC workload exchange`
   — contracts (`status-page.ts` edits + `chatops.ts` + `workload-identity.ts`)
    - BFF modules (`status-page/**`, `chatops/**`, `workload-identity/**`), with
      §3.1 + §3.2 + §3.3 applied in the same change.
3. `feat(dashboard): C09 public status subscriptions, ChatOps and workload identity settings`
   — C's files (§4) + §3.4–3.7 snippets, after contracts `build:types`.
4. `docs: C09 integration notes` — this file.
