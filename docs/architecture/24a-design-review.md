# 24a — Design review: the extensibility program, adversarially

**Scope:** docs [20](./20-service-settings-model.md), [21](./21-settings-diff-engine.md),
[22](./22-network-middleware.md), [23](./23-plugin-platform.md), [24](./24-extensibility-program.md),
read against the repo at the time of writing. No source change is proposed; every finding names
the smallest correction and the slice (S0–S12, doc 24 §24.2) that must absorb it.

**Method.** For each design claim I checked the file it cites, then checked what the *other* design
assumes about the same fact. The failures below are mostly not missing features; they are two
normative documents disagreeing about one shape, one owner, or one write path. Those are cheap now
and expensive after S6.

**Severity legend.** `B` = blocks S2/S4 if not decided; `H` = ships a wrong or unsafe behaviour;
`M` = operator-visible gap or a test that cannot catch the bug it claims; `L` = test debt.

---

## Blockers

### B1 — The "five shared types" are already five disagreements

**Breaks.** Doc 24 §24.1.2 declares the exact shapes to agree before P0. Three of the five are
incompatible with the doc that owns them:

| Type | Doc 24 | The owning doc |
|---|---|---|
| `CapabilityFacts` | `runner, builder, stack, primitive, environmentKind, tls, traefikVersion, nodeCount` | Doc 22 §3: `traefikVersion, tls: 'edge'\|'acme'\|'none', lane, ingressTasks, canDial(address), secretsAvailable` |
| `ChangeSeverity` | `noop\|scale\|rollout\|recreate\|route\|release\|approval\|destructive\|blocked` | Doc 21 §21.6: `noop\|info\|scale\|route\|dns\|rollout\|recreate\|destructive\|blocked` |
| `ImpactReport` | `changes, blocked, confirmations, notices, readyToSave, impactHash` | Doc 21 §21.6: + `verdict, summary, artifacts, kept, release, approval, predicted, context, notices` |
| `Contribution` | `{kind, id, from, version, descriptor}` | Doc 23 §3: `ResolvedContribution {kind, extensionId, version, installId, id, order, origin}` + `Shadowed` |

Doc 24 also says `capabilities` owns `ImpactReport`, while doc 21 §21.6 says the zod schema is
"owned by the package" — `packages/settings-diff/src/schema.ts`. Two homes for one wire contract,
and doc 22's `IngressChangeSet` / `RouteImpact.risks: 'warning'|'problem'` is a third severity
vocabulary that doc 24 claims to have collapsed.

**Where.** `docs/architecture/24-extensibility-program.md` §24.1.2 vs `21` §21.6.1 / `22` §3 / `23` §3.

**Correction.** One package (`capabilities`) owns the types *and* the zod schemas; `settings-diff`
imports them and owns only the derivation. Split `CapabilityFacts` into `ServiceProfileFacts`
(static, browser-safe) and `IngressFacts` (runtime-probed), and delete the abridged tables in 24 in
favour of a link to the real definitions. `canDial` is a function; it does not belong in a package
24 calls "pure data, no I/O".

**Slice:** S1.

### B2 — `capabilities` is not a leaf, and the registry needs a dashboard-only type

**Breaks.** Doc 24 §24.1.1 puts `SettingSpec` in `packages/capabilities`; doc 20 §20.3.1 puts every
file, including `spec.schema.ts` and `registry.ts`, in `packages/contracts/entities` and says it is
"the lowest layer". Doc 24 then has `contracts/entities` re-export the DSL from `capabilities`.
That is only safe if `capabilities` imports nothing — but the spec needs `RunnerId`, `BuilderId`,
`SettingControl` and `Primitive`, which live in entities/contracts. The moment `capabilities`
imports entities, entities importing capabilities closes a cycle:

```
capabilities ──(RunnerId, BuilderId, SettingControl)──▶ contracts-entities
      ▲                                                        │
      └────────────(evaluate, SettingSpec, ChangeSeverity)─────┘
```

Separately, `Primitive` exists only in `apps/dashboard/src/domains/topology/types.ts:40`.
Doc 20 puts `supports.primitives?: Primitive[]` and `defaultFrom: {op:'primitive'}` in a package the
dashboard imports; the dependency has to point the other way, so today the registry cannot be
written in entities at all.

**Where.** `24` §24.1.1, `20` §20.3.1–§20.3.2, `apps/dashboard/src/domains/topology/types.ts:40`,
`packages/contracts/entities/package.json`.

**Correction.** Make the direction explicit and one-way: `capabilities` (no workspace deps, own
`RunnerId`/`BuilderId`/`Primitive` string unions) → `contracts-entities` (concrete `SETTING_SPECS`,
re-export) → `project-contracts`/`extensions`/apps. Move `Primitive` out of the dashboard into
`capabilities` and update the dashboard import. Add a `check:di-graph` rule for the new edge so this
cannot regress.

**Slice:** S1 (definitions), S2 (registry placement).

### B3 — `services.settings` column vs `service_settings` table: two normative answers

**Breaks.** Doc 20 §20.4.2 rejects a new table in as many words ("No new join table … A service's
own settings are one sparse document") and specifies `services.settings jsonb` +
`services.settings_version`. Doc 24 §24.3 defect 0.1 says "separate `service_settings` table", S2
says "`service_settings` storage (0.1)", and D2 *recommends the own table* because the FK and unique
index encode group semantics. The two documents cannot both be the migration.

The choice also changes the runtime read (`services` already has runtime/fleet readers per
`table-ownership.ts`), the dual-write projection, and whether a `groups.apply` service upsert can
wipe settings (see B7).

**Where.** `20` §20.4.2, `24` §24.3 #0.1 and §24.5 D2, `packages/nest/schema/src/global/project/deployment.ts`.

**Correction.** Pick the column and delete D2, or pick the table and rewrite 20 §20.4.2 + §20.9 P0.
My recommendation is the column: it is one sparse document, `services` is already shared-read, and a
second table buys a join and a second write path for no invariant the column lacks. Do not leave D2
in the doc as "recommendation" — S2 will implement whichever it reads last.

**Slice:** S2, decided before S2 starts.

### B4 — Retyping `service_environments.overrides` deletes a live, contract-exposed field set

**Breaks.** Doc 20 §20.4.2 says the overlay column "exists" and only needs retyping to
`{ settings?: ServiceSettingsOverlay }`. The real column is
`{ disabled?, replicas?: {min,max}, strategy?, providerRefOverride?, runnerRefOverride?,
dependencyBehavior?, dependencyLinkPolicy? }` (`packages/nest/schema/src/global/project/environment.ts:237`),
validated by `serviceEnvironmentExecutionOverrideSchema` and exposed as the public
`serviceEnvironmentLinkInputSchema` (`packages/contracts/entities/src/entities/project/service-environment-link.schema.ts`),
used by `environment-config-validation.ts` and the environment-links contract. A retype silently
drops every one of those keys and breaks the contract's `.strict()` schema on the next read.

**Where.** `20` §20.4.2, `environment.ts:226-264`, `service-environment-link.schema.ts`,
`service-overrides.schema.ts`.

**Correction.** Make it additive in S2: `overrides = { …existing keys, settings?: ServiceSettingsOverlay }`.
Migrate `replicas.min/max` → `runtime.replicas` bounds and `strategy` → `runtime.strategy` in a later
phase, then delete the legacy keys when the link contract version bumps. Do not widen the column
shape in the same release that adds the registry.

**Slice:** S2.

### B5 — `compileServiceSettings` changes `effectiveConfig` and loses three live fallbacks

**Breaks.** Doc 20 §20.7.1 leaves `effectiveConfig: Record<string, unknown>` unpinned while replacing
the resolver body. Today `effectiveConfig` is a specific object
(`deployment-request-resolution.ts:527-593`) and it is what `hashReleasePlan` and
`hashDeployableConfig` hash (same file, `:806-900`). If S4 emits the settings envelope, or a
different key order/shape, **every existing deployment's plan hash changes** and every service
shows "Redeploy needed" on upgrade, with a diff that says the config moved.

Three legacy reads are not registry keys in 20 §20.4.1 and disappear when the resolver reads
"settings only":

- `port = input.service.port ?? ports[0] ?? null` (`:538`) — `builderConfig.ports` is not
  `runtime.portMappings`.
- `cpuShares` / `memoryLimitBytes` fall back to `metadata.resources.cpus` / `.memory`
  (`:616-621`) — `metadata` is absent from `ServiceSettingsV1`.
- `gracefulShutdownSeconds`, `volumeMounts`, `secretRefs`, `buildArgs`, `buildSecrets`,
  `composeFile`, `startCommand` all come from `builderConfig` (`:579-591`), which the settings model
  re-keys.

**Where.** `deployment-request-resolution.ts:412-432, 527-700`; `20` §20.4.1, §20.7.1.

**Correction.** Pin `effectiveConfig` to the legacy projection for S4 and add a golden test that the
compiled plan's `effectiveConfig` is byte-identical to the pre-S4 resolver for every fixture. Add
the three fallbacks to `migrateLegacySettings` (write `runtime.port` from `ports[0]`, resources from
`metadata.resources`, compose keys from `builderConfig`) before deleting the reads, and prove them
with a fixture each. If a new `effectiveConfig` is genuinely wanted, version the hash; never
rehash history.

**Slice:** S4.

### B6 — The preview guard does not guard the write

**Breaks.** Doc 21 §21.6.1 says the BFF recomputes the report, refuses a mismatch with `409
ImpactStale`, "and only then calls the project service". The project service never receives
`expectedImpactHash`, so the check is a TOCTOU: a group setting or a tree apply that lands between
the BFF's check and the project write is applied silently. Doc 24 §24.5(4) then states "`impactHash`
is the only guard" while doc 20 §20.8.1 has `baseEtag` as a second, undefined guard — and doc 20
§20.8 keeps `services.update` as a working alias, which is exactly the CLI path and has no hash at
all.

`etag` itself is never defined. If it hashes only the service's own document, a `groups.apply` that
changes an inherited replicas value leaves it valid (see B7).

**Where.** `21` §21.6.1, `24` §24.5(4), `20` §20.8/§20.8.1, `apps/api/tier/project/src/modules/group/repositories/group.repository.ts:522`.

**Correction.** One verifier, in the writer, inside the transaction that reads the ancestor chain:
`patchSettings(expectedImpactHash)` recomputes from the same rows it is about to write against, and
the BFF forwards the token, it does not check it. Define
`etag = hash(own settings, overlay, tree_revision)` where `tree_revision` is bumped by every write
that can change an inherited value. Route the legacy alias through the same function after
translation. The `409` must name the facet that moved (`context.facets` diff), because a rotated
secret invalidates a preview for a reason the operator cannot see.

**Slice:** S2 (`tree_revision`/etag), S6 (write-path verification).

### B7 — `groups.apply` is a full replace and `keepsValue` cannot enforce the new arrays

**Breaks.** `GroupRepository.apply` opens a transaction that deletes every group not in the payload
(`notInArray(ids)`), deletes **all** `group_settings` for the kept groups, and re-inserts the
client's list (`group.repository.ts:607-645`). It then rewrites `services.groupId` for every service
in the payload (`:691`). Consequences for this program:

- Two tabs editing different groups: the later save wipes the earlier one's settings. This is the
  inheritance source the new resolver reads.
- Moving a service to another group changes its inherited replicas/resources/health and therefore
  its deploy plan, with no preview, no impact hash, and no audit row — doc 24 §24.6 promises "no
  hidden behaviour".
- `keepsValue` (`group.repository.ts:80-90`, duplicated at `tree/settings.ts:100-108`) compares
  arrays with `Array.includes`, i.e. by reference. The new `merge` arrays are arrays of **objects**
  (`runtime.volumes`, `build.args`, `portMappings`, `placement.constraints`). A parsed row never
  `includes`-equals the inherited row, so one enforced group volume makes every child write fail
  with "you can add but not remove", for every volume, including unrelated ones.

**Where.** `group.repository.ts:80-90, 522-720`; `apps/dashboard/src/domains/tree/settings.ts:54-133`;
`20` §20.3.5, §20.5.1.

**Correction.** Make `apply` a patch keyed by id with a `tree_revision` precondition, and delete only
rows explicitly absent from the payload. Replace `keepsValue` with one shared deep comparison:
arrays by the row identity (`RowsControl.identity` / `uniqueBy`), maps key-wise, primitives `===`.
Moving a service must invalidate the settings etag and produce an impact report, or be refused while
the service has settings.

**Slice:** S2.

---

## High

### H1 — The middleware kind registry has three homes and one of them is `shared`

**Breaks.** Doc 22 §3 and 23 §6.5 place `MiddlewareKindRegistry` in
`apps/api/tier/fleet/src/modules/ingress/kinds/`. Doc 24 §24.5(2) places it in
`apps/api/shared/.../traefik` "because it renders Traefik config". `apps/api/shared/AGENTS.md` says
shared "must not import the BFF or a service (`check:di-graph` enforces it)". A fleet-owned
extension contribution therefore cannot reach a shared registry, and a shared registry cannot hold
22's `render` function if the contribution is only a `KindDescriptor` (data) as 24 §24.1.1 says.
The result is either a cycle or a registry that cannot render the kinds it lists.

**Where.** `22` §3, `23` §6.5, `24` §24.1.1/§24.5(2), `apps/api/shared/AGENTS.md`.

**Correction.** Split the seam: `KindDescriptor` + `CapabilityFacts` in `capabilities`; the registry
and every `render` in fleet (as 22/23 say); the runtime never renders middleware, it consumes the
published document through a port. Delete 24's "registry stays in shared" sentence.

**Slice:** S7.

### H2 — A chain is stored twice, and `routing.chains.mode` breaks the static spec model

**Breaks.** Doc 22 §2.5 resolves chains from group/service/route levels. Doc 22 §9 stores the same
fact as `group_settings.routing.chains` (list, merge) and also puts `scope` on
`traefik_middleware_chains`. Two authorities for "which chain applies here", one in a
project-owned table, one in a fleet-owned table. Nothing says which wins on disagreement.

Doc 22 §2.5 also introduces `routing.chains.mode = 'override'`, a key that changes the *merge
semantics of another key*. Doc 20 §20.3.2 makes `mode` a static property of one `SettingSpec`; the
registry has no `modeKey`. And the enforcement function doc 22 names is `validateWrite` in
`apps/dashboard/src/domains/tree/settings.ts:110` — the browser — while doc 20 §20.5.2 says the
server's resolver is authoritative and the browser copy is a preview cache.

**Where.** `22` §2.5, §9; `group.repository.ts`; `tree/settings.ts:110`; `20` §20.3.2/§20.5.2.

**Correction.** Chain *assignment* in `group_settings` only (project owns the tree); chain
*definition* in fleet; `scope` on a chain is an edit-ownership fact, never a resolution input.
Model a chain as its own aggregate with its own ordered resolver and enforcement, not as a `merge`
setting with a hidden mode switch. Put the single enforcement function in `capabilities`/entities
and have both the repo and the dashboard call it.

**Slice:** S7.

### H3 — Publish is not atomic, and one bad route freezes every route

**Breaks.** Doc 22 §4.5 says both writers "are already atomic". Neither is:

- The HTTP endpoint builds a fresh document on every poll
  (`traefik-ingress-config.controller.ts:53-76`); Traefik polls independently per task, so two
  ingress tasks can serve different documents for the length of a publish. An `ipAllowList` addition
  is enforced on one node and not another.
- The compose writer rebuilds on a 10 s tick and writes a whole file
  (`managed-ingress-config-publisher.service.ts`, `PUBLISH_INTERVAL_MS`). Atomic per file, not per
  cluster, and not from a snapshot.
- Doc 22 §4.1: "A route with any refused entry is not published. The ingress keeps serving the last
  good configuration." With a single-document publish, that means a tenant's invalid chain blocks
  *every other tenant's* route change. The blast radius of one bad config is the platform, which is
  the opposite of the deny-by-default intent.

Doc 22 §8 promises the endpoint "serves the last published snapshot, never an ad-hoc build"; the
controller does the opposite.

**Where.** `traefik-ingress-config.controller.ts`, `managed-ingress-config-publisher.service.ts`,
`22` §4.1/§4.5/§8.

**Correction.** Publish a content-addressed snapshot row, serve only that snapshot, and include a
revision in the document; record which tasks reported which revision. Quarantine at the **route**
granularity: drop the offending router (it 404s, fail-closed for that host) and publish the rest,
with the refusal reported per route id. Document the bounded per-task skew and add a chaos test.

**Slice:** S8.

### H4 — `forwardAuth` is an SSRF primitive on every ingress node, gated by a permission that does not exist

**Breaks.** Doc 22 §3.1 requires `forwardAuth.address` to be "an absolute URL on a reachable host"
and checks `canDial(address)`. That is a request the ingress makes from inside the platform network,
to an address a tenant supplied. The only SSRF guard in the tree is
`apps/api/shared/src/core/modules/notifications/ssrf.ts`, and it is notification-scoped (and itself
documents a DNS-rebinding ceiling). Nothing rejects `http://169.254.169.254/…`,
`http://global-db:5432`, or another tenant's overlay service. The endpoint runs on every node.

Doc 22 §10.5 gates writes on `service:ingress:write` and `ingress:manage-platform`; the authz
catalogue (`packages/auth/src/authz/definition.ts:272-278`) has only
`service:read|create|update|deploy|delete`. Doc 23 §5.1 correctly says permissions are that catalogue
verbatim and `isPermission()` validates them, so 22's gates are unimplementable as written.

**Where.** `22` §3.1/§4.3/§10.5, `notifications/ssrf.ts`, `authz/definition.ts:272`.

**Correction.** Add a `service.ingress` action set to the authz definition (a code change, not a
role). At compile time, resolve the `forwardAuth` host and refuse link-local, RFC1918, CGNAT,
metadata and `*.deployer.*` overlay names; pin the resolved address, or require a project-level host
allowlist for any off-list target. The ingress cannot use the Node resolver, so this is a
compile-time allowlist plus a re-check on publish, not `ssrf.ts` at request time.

**Slice:** S7.

### H5 — `customRequestHeaders` can defeat the trust boundary

**Breaks.** Doc 22 §3.1 refuses `customRequestHeaders.Host` and nothing else. `X-Forwarded-For`,
`Forwarded`, `X-Real-IP`, `X-Forwarded-Proto` are accepted. A route that sets
`X-Forwarded-For` makes `ipAllowList` and `forwardAuth`'s `trustForwardHeader` see the attacker's
value; `X-Forwarded-Proto` can flip a scheme check. Header values are not checked for CR/LF/NUL
either, so the config builder's YAML round-trip is the only barrier.

**Where.** `22` §3.1 (`headers`), `traefik/config-builder/builders/middleware-builder.ts`.

**Correction.** One deny list in `validate`: hop-by-hop headers, `Host`, `X-Forwarded-*`, `Forwarded`,
`X-Real-IP`, `X-Original-URL`; and reject control characters in every key and value. Add the pair to
`conflicts.spec.ts` so it cannot regress.

**Slice:** S7.

### H6 — Blue/green and canary are not expressible in the contract that would save them

**Breaks.** Doc 22 §5.4 says both are "one router with a weighted backend" and that this is "already
expressible". At the builder level true (`ServiceBuilder.weighted`), but the authoring contract is
not: `ingressRouteInputSchema` (§8.1) has a required `target` and no `split` field, so a canary
cannot be saved. Nothing creates the second (`svc-shop-canary`) backend, health-checks it, or
defines who owns the weights; `trafficSplit` renders a `weighted` service but no chain compiler
calls it. A Traefik `weighted` service has no passive health check: a dead canary sends its share of
traffic to 502.

**Where.** `22` §2.3, §5.4, §8.1, §3.1 (`trafficSplit`).

**Correction.** Add `split` to `ingressRouteInputSchema` and make `target`/`split` exclusive; require
a `healthCheck` on each weighted member; assign the rollout to the runtime runner (which already
owns swarm `UpdateConfig`) and make the ingress only carry the weights. Or delete the canary claim
from 22 until a real rollout owner exists.

**Slice:** S8.

### H7 — Disable-during-release is a no-op for most extension seams

**Breaks.** Doc 23 §3.3: "disable removes the contributions from every registry before the row is
written, so a request in flight cannot resolve a disabled kind." The registries are built once:

- `BuilderRegistry` is provided at module init with a static array
  (`apps/api/tier/runtime/src/modules/deployment/deployment.module.ts:482-485`).
- `ChannelAdapterRegistry.register` runs at boot.
- `MiddlewareKindRegistry` registers at construction (`22` §3.3).

Only `RuntimeRunnerRegistry.execute` builds its `all` array per call
(`runtime-runner-registry.service.ts:70-90`). So disabling an extension builder, channel or
middleware kind changes the database and the dashboard, but the runtime keeps offering it until a
process restart — the exact opposite of the documented guarantee.

**Where.** `23` §3.3/§6.1, `deployment.module.ts:482`, `runtime-runner-registry.service.ts`,
`22` §3.3.

**Correction.** Every seam reads `resolveContributions(kind, enabled, manifests)` on dispatch (or on
a revision counter with a short TTL), never at construction. Add one acceptance test per seam:
disable, dispatch, assert `ExtensionRefused` naming the id, no restart.

**Slice:** S9.

### H8 — The circuit breaker will disable healthy builders

**Breaks.** Doc 23 §4.4: N=5 consecutive failures in 5 minutes flips the install to `degraded` and
stops dispatching. A builder's normal failure is `BuildFailed` — a bad Dockerfile, a failing test
suite, an npm registry timeout. Five of those in five minutes is a normal afternoon, and the breaker
would take the builder away from every service. Doc 23 says builders use "the deployment's own job
deadline" but does not exempt their ordinary failures from the counter.

**Where.** `23` §4.4, `builder-registry.service.ts`, `deploy-lifecycle-hook.interface.ts`.

**Correction.** Count only infrastructure-level failures (`ExtensionFailed`: crash, contract
violation, timeout of the extension call itself). Attribute `BuildFailed` to the extension for the
UI but never trip the breaker on it. Add a spec that five user-code build failures keep the builder
available.

**Slice:** S9.

### H9 — Secret redaction is key-name heuristic, and settings have no history at all

**Breaks.** Doc 20 §20.12 and §20.4.3 promise "every error path for a secret reports presence only;
the config-history snapshot redacts". The redactor is `redactSnapshot` in
`apps/api/tier/project/src/modules/config-history/domain/config-snapshot.ts:28-78`: a key-name regex
(`secret|password|token|…`) plus a `*environmentvariables$` map rule. It will not redact
`build.args[].value` (an operator can put a token there), `release.preDeployCommand`, or a value
under a path whose name does not match. The new `settings` envelope is not a snapshot field at all:
`SERVICE_SNAPSHOT_FIELDS` (`config-snapshots.ts:30`) does not include it.

Worse, service config is not in the ledger today: `recordConfigRevision` is called from
`project.service.ts` (project/environment) and **never** from `service.service.ts`. So "roll back a
settings change" has no mechanism to build on, and doc 20's risk table assumes one exists.

`Provenance.layers[].value: JsonValue` (20 §20.5.3) and `impact.changes[].to` (21 §21.6) also have
no masking rule; doc 21 masks env values in the adapter, but an arbitrary `secret: true` spec is
registry-driven and the package that renders provenance does not consult the registry in that
position.

**Where.** `20` §20.4.3/§20.5.3/§20.12, `21` §21.5, `config-snapshot.ts`, `config-snapshots.ts:30`,
`service.service.ts`.

**Correction.** One `maskSettings(value, specs)` driven by `spec.secret`, applied at every read
boundary: read model, provenance, `explainSetting`, impact report, config revision, compiled plan,
ingress snapshot. Extend `SERVICE_SNAPSHOT_FIELDS` with `settings` and call `recordConfigRevision`
from the settings write (after the write, as `record.ts` requires). Test with a marker placed in
every `secret: true` spec, not one.

**Slice:** S2 (masking + snapshot), S6 (history call).

### H10 — Permission escalation is self-approved, and the approval crosses a table owner

**Breaks.** Doc 23 §5.3 requires a fresh approval when an upgrade widens `access`, and the input
schema (§7.3) carries `approveEscalation: z.boolean()`. The same caller who requests the upgrade can
set it. Meanwhile "recorded through the existing approval flow (`access_requests`, identity)" means
fleet writes an identity-owned table, which `table-ownership.ts` forbids (one writer per fact) —
fleet would need to call identity.

**Where.** `23` §5.3, §7.3 `extensionInstallInputSchema`, `table-ownership.ts`.

**Correction.** Escalation is a separate decision by a *different* actor who holds the permissions
being granted; the boolean becomes an `approvalId` created by identity. Fleet emits
`extensions.install.escalation-requested`; identity owns and closes the row. Re-check the installer's
permissions at enable time, not only at install.

**Slice:** S10.

---

## Medium

### M1 — The impact report is unbounded, and `blocked` makes a broken service uneditable

`changes[]` has no `truncated`/limit, unlike `diffDeployableConfig` (`deployment-request-resolution.ts:914-970`).
A 200-row volume edit produces 400 changes, all shipped to the sheet. Add a stable cap, counts by
capability, and UI grouping.

`blocked` includes `executor-registry` and `trigger-policy` — properties of the *saved service*, not
of the patch (`21` §21.7.1). A service saved with `kubernetes` (`SERVICE_RUNNER_EXECUTIONS` marks it
`unavailable`, `executor-registry.ts:71-76`) cannot save an unrelated fix, because `readyToSave` is
false for every patch. Block only on issues caused by the patch; service-level problems are
`notices[]` with Save enabled.

**Slice:** S5, S6.

### M2 — Two preview endpoints, two truths

Doc 20 §20.8.1 `patchSettings?dryRun` returns the **read model**; doc 21 §21.6.1 `settingsImpact`
returns the **report**. The form's inline errors come from the first, the button from the second,
and the browser test asserts a client-side block while `readyToSave` is server-side. They can
disagree. Return `{ readModel, impact }` from one preview call, or make `dryRun` return the impact
report plus the resolved issues.

**Slice:** S6.

### M3 — `etag` is undefined, so "stale but valid" is the default

Doc 20 names `baseEtag` and `stale_etag` but never says what is hashed. No etag exists in
`svc-project` today. If it covers only the service's own document, two tabs editing different keys
both succeed and both are "valid"; a `groups.apply` invalidates nothing. Define
`etag = hash(own settings, overlay, tree_revision)` and test: edit a group, read a service, etag
changes.

**Slice:** S2.

### M4 — The registry test forbids the state the impact test requires

Doc 20 §20.10: "every declared runner is executable per `SERVICE_RUNNER_EXECUTIONS`, so a spec
cannot target a runner PROJ-041 refuses." Doc 21 §21.10 fixture 7 requires a legacy row saved with
the `kubernetes` runner to produce `blocked`. The derived schema cannot both refuse to declare the
profile and parse the row; §20.3.8's "runtime re-parses the stored envelope" then turns a
`blocked` service into a parse failure. Declare every runner id with `supports`, derive the strict
schema only for executable profiles, and keep a permissive read schema for legacy rows.

**Slice:** S2, S5.

### M5 — `extra` swallows keys the compose executor actually reads

Doc 20 §20.4.4 sends `composeFile`, `composeContent`, `profiles`, `declaredServices`, `authSecretRef`
to `extra` with a warning. But `composeStackRunnerConfigSchema`
(`packages/contracts/entities/src/entities/service/runner-config.schema.ts:16-50`) requires
`strategy`/`networkMode`/`gracefulShutdownSeconds` and the compose runner reads `appName` and
`composeFile`. If those land in `extra`, S4's `requireSetting` fails the deploy or the stack loses
its file. Classify each legacy key by whether an executor reads it (the parity table is the
evidence), map it or refuse the write with a 4xx — never "preserve and hope".

**Slice:** S2.

### M6 — Environment overrides for `rows` are not sparse

Doc 20 §20.8.1: arrays are replaced wholesale, identity lives in the array. For a
`scope: 'environment'` key edited in staging, that means adding one staging volume replaces the
service's whole volume list, deleting the production mounts. Environment rows for `rows` controls
need `{ upsert: Row[], remove: string[] }`, or merge-by-identity with an explicit tombstone.

**Slice:** S2.

### M7 — Convergence has no availability rule; node-local secrets have no path

Doc 23 §4.2 refuses all new work while any node is behind, with 60 s polling and a leader lease. One
dead node blocks every build indefinitely, and "new builds that could land on B are refused"
requires knowing placement before the swarm schedules the job. Bound it: a declared work-pool, a
time-bounded `degraded` window with an explicit override, and node affinity when the pool is
partially converged. Separately, §5.2 says node-local secrets are sealed per node but never says who
serves the sealed blob or when it is re-sealed; an in-process extension then holds the plaintext in
`svc-runtime`'s heap, which §4.1 correctly calls "not a sandbox". Extend
`secrets-lifecycle.md` with the extension data key, the fetch ref and a rotation test.

**Slice:** S9, S10.

### M8 — Mirror trust is circular and `fileRoot` is any path

Doc 23 §7.2: `extension_mirrors.trustedKeyIds` "trust roots this mirror may introduce". A mirror
that may introduce a key signs its own `index.json`; the first fetch is TOFU, not a root of trust.
`fileRoot` is "an absolute path readable by the service" — `/`, the secrets volume, anything.
`extensions.mirrors.*` has no stated capability. Require the same capability as publisher-trust
management, never let a mirror introduce a key (only serve already-trusted ones), and constrain
`fileRoot` to a configured root resolved without `..`.

**Slice:** S10.

### M9 — Sub-service inheritance is dropped without a replacement

Doc 20 §20.5.1's ladder is project → group → service → environment. The current code folds
**parent services** (`service.service.ts:1317`, `service-effective-config.ts` `mergeServiceConfig`,
lists *replaced*), and 20 §20.1.3 lists that mechanism as one of the four to replace. Nothing in the
new ladder adds a service-ancestor level, and the merge semantics differ (`mergeValues` unions
arrays; `mergeServiceConfig` replaces them). Either add the level with an explicit list rule, or
state that sub-service inheritance is retired and migrate the readers in the same slice.

**Slice:** S2.

### M10 — `group_setting_allows` cannot narrow a `rows`/`map`/union control

`kind:'values', values: string[]` / `kind:'range'` (`group.ts:83-100`) has no representation for an
array of rows or a keyed map. Doc 20 §20.5.2 says "their semantics do not change", which means the
new controls cannot be narrowed by a group at all. Either declare which controls are not narrowable
and refuse an `allows` row for them, or extend `allow` with a row/map form; do not leave a control
that silently ignores its narrowing.

**Slice:** S2.

---

## Low — testing

### L1 — Two proposed tests are tautological or impossible

- `determinism` runs `LC_ALL=tr_TR.UTF-8` against code that is forbidden to call `localeCompare`.
  It cannot fail, and it does not test the `manifest-diff.ts:451,1192` call it criticises. Replace
  with a repo lint/ban on `localeCompare` in every hash/diff path, and a test over the old diff.
- `resolve-parity` ("byte for byte the golden captured from the pre-move runtime") is only
  meaningful if the golden is committed **before** S4. If it is generated after the move it asserts
  the new output equals itself. Make the fixture part of S3's exit, not S5's.

### L2 — The binding tests check strings, not artifacts

`compile-service-settings.spec.ts` "every `consumer: 'plan'` binding reaches its declared target"
can pass with a `binding.to` string and no code that writes it. Add one mutation test per binding:
change only that setting, assert the compiled artifact leaf changes; change nothing, assert it is
unchanged. This is also the only test that would catch the B5 fallbacks.

### L3 — `clamp` contradicts the code, and `no-secret` is one marker

`applyResolvedExecutionRules` returns the **unparsed** settings when `safeParse` fails
(`deployment-request-resolution.ts:412-432`), so an out-of-range replicas is left as-is, not
clamped; the `clamp` invariant would fail for the right reason. Fix the code or the test.

`no-secret` uses one `sk-live-…` marker in two fields. Iterate every `secret: true` spec and every
read path (view, provenance, explain, impact, revision, compiled plan, ingress snapshot), because
redaction is per-path.

### L4 — Missing tests that matter more than the proposed ones

- Fuzz the predicate DSL: no throw on any JSON, `not(not(c))` ≡ `c`, unknown key is an issue not a
  crash, deep nesting bounded.
- Property tests for `canonicalJson`: key order, `-0`, `1e9` vs `1000000000`, Unicode NFC/NFD in
  paths/hosts, `undefined` in arrays/objects.
- Concurrency: two `patchSettings` with the same etag; `patchSettings` racing `groups.apply`;
  assert one loses with a typed conflict, never a silent overwrite.
- Ingress chaos: kill the leader mid-publish, poll while a candidate is being written, two tasks on
  different revisions; assert the served document is always a whole validated snapshot.
- Accessibility: `aria-live` on the blocked block, keyboard row reorder, axe on the sheet. The
  current `qa` cases assert text only and would pass a mouse-only editor.
- Keep `mock.ts` seeds as JSON before S12 deletes the file; `migrate.spec` cites them as fixtures.

---

## Decisions required before S2

1. **Storage:** `services.settings` column or `service_settings` table. Delete the losing option
   from both documents in the same commit.
2. **Package direction:** `capabilities` is a leaf with no workspace dependencies; `contracts-entities`
   imports it; `Primitive` and the shared unions move there. One owner for the DSL, the registry
   and the impact schema.
3. **`effectiveConfig`:** is the legacy shape frozen for S4 (yes, if history hashes must not move)?
   If not, the hash migration plan and its user-visible effect.
4. **Write guard:** the writer verifies `expectedImpactHash` inside its transaction; `etag` includes a
   `tree_revision` bumped by any ancestor write. The BFF forwards, it does not check.
5. **`overrides`:** additive `settings` sub-key for at least one release, or a breaking contract
   change with a migration. `serviceEnvironmentLinkInputSchema` is public.
6. **Chains:** a chain is an aggregate (own resolver, own enforcement) or a `merge` setting. If the
   latter, `mode` may not be switched by another key.
7. **Permissions:** add `service.ingress` actions to the authz definition, or reuse
   `service:update` + `settings:manage`. Doc 22 §10.5 cannot ship against today's catalogue.
8. **Redaction:** one spec-driven `maskSettings` on every read boundary, and settings writes call
   `recordConfigRevision`. This is the precondition for rollback and audit.
9. **Sub-services:** keep the parent-service inheritance (add the level and reconcile list
   semantics) or retire it explicitly and migrate the readers.
