# 24 — The extensibility program

Four designs describe one change from four sides:

| Doc | Subject | Owns |
|---|---|---|
| `20-service-settings-model.md` | the settings registry, conditional form data, inheritance | **what may be configured** |
| `21-settings-diff-engine.md` | prediction of what a change does, before Save | **what a change will do** |
| `22-network-middleware.md` | definitions → chains → routes, middleware kinds | **how traffic is treated** |
| `23-plugin-platform.md` | manifests, isolation, registries, marketplace | **who may add kinds** |

**Grounded appendices** (code-verified detail; where an appendix contradicts a design, the
appendix wins and the design is corrected in the implementing slice):

| Appendix | Contains |
|---|---|
| `20a-settings-inventory.md` | 320+ real settings, their storage, consumer, defaults, migration risk; fake/browser-only and no-consumer lists |
| `21a-impact-test-vectors.md` | 14 before/after vectors with expected severities, confirmations and conformance assertions |
| `22a-middleware-kind-catalog.md` | 22 kinds with exact Traefik 3.6 JSON, validation, requirements, 73 renderer cases |
| `23a-extension-examples.md` | five worked manifests and the anti-patterns |
| `24a-design-review.md` | hostile review: 7 blockers, 10 high, 10 medium, 4 test-debt findings |

This document is the program: the shared spine, the dependency order, the immediate
defects that block all four, the small types that must be agreed **before** any of them is
implemented, and the delivery slices with their exit criteria.

Read the four documents for detail. This one decides what is built first and what is
shared, so the four cannot grow four registries, four diff engines or four explanations.

---

## 24.1 The spine

One rule produces everything else:

> A **capability** is declared once as data; every consumer reads that declaration, and the
> only place a capability's effect is computed is the compiler that turns settings into a
> deployment request and an ingress document.

Consequences, all of which the four documents already assume but none states centrally:

1. **One declaration, four readers.** The settings registry (`20`), the dashboard generic
   form (`20` §7), the diff engine's field labels (`21`), and the extension manifest's
   `config.fields` (`23` §3) all read the same `SettingSpec`. An extension that adds a
   field contributes a `SettingSpec`; it does not ship a form.
2. **One compiler.** `compileServiceSettings(settings) → DeploymentRequest` (`20` §6) is
   the only function that turns values into what the runtime executes. The diff engine
   diffs the *output* of that compiler (`21` §4), never the settings themselves, so
   "preview says scale-only" and "deploy recreated" cannot both be true.
3. **One ingress compiler.** `compileIngress(service, environment) → IngressDocument`
   (`22` §6) is the only producer of routes and middleware. The publisher writes its
   output; the diff engine diffs its output; the rollout check parses it.
4. **One kind seam.** Builders, runners, deploy hooks, notification channels, middleware
   kinds, settings field kinds, source providers and panels register through one
   `ContributionRegistry` (`23` §6). Core registers first; an extension can never shadow
   core silently (winner + `shadowed` is reported).
5. **One preview/apply contract.** A preview returns an `impactHash`; Save submits it;
   a mismatch is `409 ImpactStale`, never a silent apply (`21` §5). This is what makes the
   diff advisory *and* authoritative.

### 24.1.1 Package and import direction

```
packages/capabilities  (new, small, browser-safe)
  ├─ SettingSpec / predicate DSL / evaluate      ← doc 20 moves here
  ├─ CapabilityFacts                             ← doc 21 and 22 both need it
  ├─ ChangeSeverity, ImpactReport, ImpactItem    ← doc 21
  └─ KindDescriptor (id, schema, requirements)   ← docs 22, 23 read it

packages/extensions
  ├─ ExtensionManifest, Contribution, compat     ← doc 23
  └─ imports packages/capabilities TYPES only    (no domain packages)

packages/contracts/entities
  ├─ the concrete registry (settings specs, field kinds)
  └─ re-exports the DSL for consumers

apps/api/tier/{runtime,fleet,bff}
  └─ adapters that register domain kinds into the ContributionRegistry
```

`capabilities` exists so `20`, `21`, `22` and `23` can share types without importing each
other's domains. It contains no I/O, no Effect, no React.

### 24.1.2 The five shared types (agree these before P0)

| Type | Shape (abridged) | Consumers |
|---|---|---|
| `SettingSpec` | `key, section, label, control, default \| defaultFrom, scope, mode, secret, supports, checks, binding` | 20, 21, 23 |
| `CapabilityFacts` | `runner, builder, stack, primitive, environmentKind, tls, traefikVersion, nodeCount` | 20 (`supports`), 22 (`requirements`), 21 (artifact choice) |
| `ChangeSeverity` | `noop \| scale \| rollout \| recreate \| route \| release \| approval \| destructive \| blocked` | 21, 22, dashboard |
| `ImpactReport` | `changes[], blocked[], confirmations[], notices[], readyToSave, impactHash` | 21, 22, BFF, dashboard |
| `Contribution` | `{ kind, id, from: 'core' \| extensionId, version, descriptor }` | 22, 23 |

If these names drift between implementations, the program fails at integration, not at
design. They get one file and one owner: `packages/capabilities/src/index.ts`.

---

## 24.2 Order of work

The dependency order is forced by what each slice reads:

```
S0  repair the ground (defects that make the rest untestable)
S1  capabilities package (types + DSL + evaluator)
S2  settings registry + resolved values + inheritance        (20 P0-P1)
S3  extract the spec builders (byte-identical goldens)         (21 Phase 0)
S4  compileServiceSettings == the resolver body                (20 P3 body, 21 Phase 1)
S5  impact engine over compiled output                        (21 Phase 1-2)
S6  settings write path + diff sheet in the dashboard         (20 P2, 21 Phase 3)
S7  ingress model + middleware kind registry                  (22 P0-P2)
S8  ingress diff + publish/rollback integration               (22 P3, 21 route items)
S9  extension manifest + registry + first-party adapters       (23 Phase 1)
S10 marketplace tables, convergence, dashboard                (23 Phase 1 rest)
S11 subpath conformance badge + release manifest impact       (21 Phase 4)
S12 delete the legacy paths                                   (20 P4, 22 P4, 23 Phase 2)
```

Hard edges:

- **S1 before S2/S5/S7/S9.** Without the shared types each implementation invents its own.
- **S3 before S5.** The diff must compare the real spec, so the spec builder must be
  extractable and golden-tested first.
- **S4 before S6.** The write path validates through the compiler; otherwise the preview
  can be right and Save still wrong.
- **S7 before S8 and before S9's middleware contribution.** The kind registry is the seam.
- **S9 after S1 and S7.** Extensions contribute kinds into registries that must exist.

S0 and S1 can start today; S2 and S3 can run in parallel once S1 lands.

---

## 24.3 S0 — repair the ground

Each of these is a defect found while writing the designs, not a feature. They make the
later slices untestable or silently wrong.

| # | Defect | Evidence | Fix |
|---|---|---|---|
| 0.1 | Service-level settings cannot be stored: `group_settings.group_id` references `groups` only, but the Settings tab writes service rows | `packages/nest/schema/src/global/project/group.ts`; `20` §20.1.2 | separate `service_settings` table (or a `scope` column with a discriminated owner) before P1; the write must fail loudly today |
| 0.2 | Build/Runtime tabs show values that are not persisted; `mock.ts` overlays them | `apps/dashboard/src/domains/service-config/mock.ts`; `20` §20.1.3 | read from the API only; delete the overlay in S6 |
| 0.3 | `ipWhiteList` is declared but Traefik v3 does not enforce it | `traefik/interfaces/middleware.interfaces.ts`; `22` §3.1 | exclude the kind, or render `ipAllowList`; never publish a dead switch |
| 0.4 | Two sources disagree on what produces routes (`customDomains` vs platform routes) | `service-network.service.ts`; `PlatformRoutesSource`; `21` §7 | domain mappings are authoritative; correct the comment and add a test that a mapping change reaches the published document |
| 0.5 | `SERVICE_CONFIG_PARITY` carries ~30 `pending`/`refused` fields by hand | `20` §20.5 | replaced by registry `binding`; until then, a test asserts the table matches the schemas |
| 0.6 | A container action provider used a class as a value (`runAction is not a function`) | fixed during the fleet audit | audit the remaining `useValue: X.live` bindings; every `live` that is a class must be `useClass` |

Verification for S0: `bun check` per tier; one browser save on the service Settings tab
that survives reload; one route change visible in the published Traefik document.

---

## 24.4 Slice specifications

### S1 — `packages/capabilities`

Contents: `SettingSpec`, the predicate DSL + `evaluate`, `CapabilityFacts`, `ChangeSeverity`,
`ImpactReport`, `KindDescriptor`, `Contribution`. Browser-safe. No Effect, no Nest, no DB.

Exit: `evaluate.spec.ts` truth table; the dashboard and a server spec import the same
evaluator; a golden test proves the package has no Node built-ins.

### S2 — settings registry and values (`20` P0–P1)

The registry in `packages/contracts/entities/src/entities/settings/`, `ServiceSettingsV1`,
`service_settings` storage (0.1), legacy migration, dual-read/dual-write, provenance and
`explain`. Dashboard reads `services.settings`; no mock overlay.

Exit: registry and migration specs green; `legacyProjection(settings)` parses with the old
schemas for every fixture; the Settings tab saves and reloads.

### S3 — extract the spec builders (`21` Phase 0)

Move `buildSwarmSpecInput` / `buildContainerCreateInput` out of the resolver with no
behaviour change; goldens recorded from the current output for representative services
(swarm replicated, global, compose, docker runner, preview).

Exit: byte-identical goldens; `deployment-contract-parity.spec.ts` unchanged.

### S4 — one resolver body

`compileServiceSettings` becomes the body of `resolveDeploymentRequest`, reading only
`settings`. Bindings replace the parity table (0.5).

Exit: contract parity unchanged; every `consumer: 'plan'` binding covered; a missing or
wrong-typed required key fails naming it.

### S5 — impact engine (`21` Phase 1–2)

`packages/settings-diff`, then `SettingsImpactService` in the runtime and
`services.impact` in the BFF. Severity from the spec diff; routes from the lane builder;
preview host from the naming service.

Exit: golden reports for the five representative services; `impactHash` round-trips;
`409 ImpactStale` on a stale hash; blocked/confirmation items render without a toast.

### S6 — write path and the diff sheet (`20` P2, `21` Phase 3)

`services.patchSettings` / `patchEnvironmentSettings` with `{ set, unset }`, server-side
enforcement, the generic form renderer, and the impact sheet before Save.

Exit: enforcement survives a service write and a tree apply; the sheet names recreate vs
scale correctly on a real service; one browser scenario in `qa/cases/settings.mjs`.

### S7 — ingress model and kind registry (`22` P0–P2)

Definitions, chains, routes, `MiddlewareKindRegistry` with 19 kinds (minus 0.3),
`CapabilityFacts` checks, deny-by-default compile, snapshot table.

Exit: render goldens per kind; resolution precedence spec; unknown kind/version/key keeps
the last good document; capability refusal names the fact.

### S8 — ingress publish, rollback, diff (`22` P3)

Compile → validate → snapshot → atomic publish; rollback; route deltas into
`ImpactReport`; `POST /ingress/preview` and `/ingress/explain`.

Exit: an invalid document is refused with the parser's reason and the live document is
byte-identical to before; a chain edit shows per-route deltas in the sheet.

### S9 — extension manifest and first-party adapters (`23` Phase 1)

`packages/extensions`, the `ContributionRegistry`, adapters for builder, runner, hooks,
channels, middleware kind, settings field kind. Convert Slack/Discord/webhook/push to
bundled manifests without behaviour change.

Exit: kind drift guard; disabled extension fails with its id; core-vs-extension shadowing
reported; one new first-party extension per class.

### S10 — marketplace surface (`23` Phase 1 rest)

`extension_*` tables, fleet module, convergence desired/report, BFF + dashboard + CLI,
attention rows for degraded installs.

Exit: install → configure → deploy through an extension builder → disable → deploy fails
naming it; partial convergence marks `degraded` and refuses new work.

### S11 — conformance (`21` Phase 4)

Post-deploy comparison of predicted vs actual (`docker service inspect`, served config),
badge in history; release manifest carries `impact`.

Exit: a drifted deploy is visible as a badge, not a log line.

### S12 — delete

Legacy columns, `mock.ts`, hand-written schemas, the parity table, the fixed middleware
builder. Repo-wide grep is the check, plus `bun check` per tier.

---

## 24.5 Reconciliations and open decisions

Resolved here:

1. **Where the settings registry lives.** Doc 20 places it in
   `packages/contracts/entities`; the shared *types* move to `packages/capabilities`
   (S1) and the concrete specs stay in contracts-entities. One DSL, two homes by
   ownership, one import path for each consumer.
2. **Who owns the middleware kind registry.** The registry implementation stays in
   `apps/api/shared/.../traefik` (it renders Traefik config); its *descriptors* are
   `KindDescriptor` values from `capabilities`; extensions contribute descriptors, the
   shared registry validates and renders. Doc 22 §3.3 already assumes this seam.
3. **Severity vocabulary.** `ChangeSeverity` is defined once in `capabilities`; doc 21's
   `scale/rollout/recreate/destructive` and doc 22's route delta kinds are cases of it,
   not separate enums.
4. **Preview authority.** `impactHash` is the only guard; a preview is not a dry-run of
   the write. The write revalidates through the compiler, and a mismatch is a typed 409.
5. **Extension execution.** Phase 1 is first-party only and in-process; kind contributions
   that execute in core paths (middleware, settings field) remain first-party in Phase 2
   (doc 23 non-goals). The diff engine and settings model must not assume third-party
   code can run in those paths.

Still open (owner decides before the slice that needs it):

| # | Decision | Needed by | Recommendation |
|---|---|---|---|
| D1 | Does `serviceRunnerType` collapse into `DEPLOYMENT_BUILDER_KINDS`? | S9 | defer to a column change after S9's registry proves the seam; do not mix it into Phase 1 |
| D2 | `service_settings` as its own table vs a `scope` column on `group_settings` | S2 | own table: the FK and the unique index already encode group semantics; widening them risks the enforced-at-group rule |
| D3 | Ingress contracts in `fleet` (doc 22) vs `shared` (runtime also compiles) | S7 | contracts in `packages/contracts/fleet` as doc 22 says; the pure compiler in `capabilities`-adjacent shared code so the runtime can call it without the fleet |
| D4 | Does the dashboard render extension panels in Phase 1 | S10 | yes, generic renderer only; no iframes before Phase 3 |
| D5 | Is `impactHash` stored on the release or only compared at write | S5 | on the release too (doc 21 §5), so history can show what was predicted |

---

## 24.6 What "done" means for the program

One operator action, end to end, with no hidden behaviour:

1. Open a service's settings. The form is generated from the registry; fields the current
   runner cannot honour are absent, fields that need a condition are hidden with a reason,
   inherited values show where they came from and what enforces them.
2. Change a value. Before Save, the sheet lists: what scales, what rolls out, what is
   recreated, which routes change, whether a release or approval is required, and what is
   blocked. Every item is derived from the spec that will actually run.
3. Save. The write validates through the same compiler; a stale preview is refused.
4. Deploy. The release records the predicted impact; after the rollout the platform
   compares prediction with the running spec and the served ingress document.
5. Add an extension. It contributes a builder or a middleware kind through the same
   registry; when it is disabled, the surfaces that used it say so by name and fail
   closed — never silently fall back to a different behaviour.

The four documents describe the parts; this program is the test that they add up to that
paragraph.

---

## 24.7 Review corrections (normative)

`24a-design-review.md` found integration breakage in the four designs. These resolutions are
final; where a design document disagrees, this section wins and the document is corrected in
the slice that implements it.

### 24.7.1 Shared types, final

`packages/capabilities` is a leaf: **no workspace dependencies**. The types it needs from the
dashboard/state today move into it, and their old homes re-export.

| Type | Final shape | Notes |
|---|---|---|
| `Primitive`, `Stack`, `EnvironmentKind` | string unions | moved out of `apps/dashboard/src/domains/topology/types.ts`; it re-exports |
| `SettingSpec` | `{ key, section, label, control, default \| defaultFrom, scope, mode, secret, supports, checks, binding }` | `supports` is a selector over `CapabilityFacts`, never an import of a runner package |
| `CapabilityFacts` | `{ runner, builder, stack, primitive, environmentKind, swarm, tls, traefikVersion, nodeCount }` | no optional field: a missing fact is a bug, not a default |
| `ChangeSeverity` | `'noop' \| 'scale' \| 'rollout' \| 'recreate' \| 'route' \| 'release' \| 'approval' \| 'destructive'` | **`blocked` is not a severity**; it is its own list |
| `ImpactItem` | `{ severity, path, artifact, explanation, confirmation?, destructive? }` | one item per artifact, not per setting |
| `ImpactReport` | `{ items, blocked, confirmations, notices, readyToSave, impactHash, truncated }` | `truncated` bounds the sheet (M1) |
| `KindDescriptor` | `{ kind, id, version, schema, validate, requirements, render? }` | render is absent for non-ingress kinds |
| `Contribution` | `{ kind, id, from: 'core' \| { extensionId, version }, descriptor }` | one registration shape for every seam |

Dependency rule, checked by a test: `capabilities` imports nothing from the workspace;
`contracts-entities` imports `capabilities`; `extensions` imports `capabilities` **types only**;
apps import all three.

### 24.7.2 Decisions

| # | Decision | Consequence |
|---|---|---|
| D1 | **`service_settings` is its own table**, keyed `(scope, owner_id, key, env_kind)` | doc 20's `services.settings` column is deleted from the design; the two writers (group, service) stop sharing a table whose FK encodes the other's semantics |
| D2 | `capabilities` is a leaf; `Primitive`/`Stack`/`EnvironmentKind` move there | dashboard re-exports; no cycle |
| D3 | `effectiveConfig` keeps its legacy shape through S4; `port ?? ports[0]`, `metadata.resources`, `builderConfig.*` fallbacks stay until S12 | existing release hashes do not move; no mass "Redeploy" badge |
| D4 | The **writer** verifies `expectedImpactHash` inside its transaction; the BFF forwards only | CLI and `services.update` cannot bypass the guard; `etag` = row version + the ancestor `tree_revision` bumped by group writes |
| D5 | `service_environments.overrides` gains an additive `settings` sub-key | `serviceEnvironmentLinkInputSchema` keeps every field it exposes |
| D6 | A middleware **chain is an aggregate** with its own resolver and enforcement, not a `merge` setting | `routing.chains.mode` cannot be flipped by an unrelated key |
| D7 | New authz resource `service.ingress` (`read/write`) and `settings:manage` are added to the catalogue | doc 22 §10.5 and `forwardAuth` ship against a real permission |
| D8 | One spec-driven `maskSettings` on **every** read boundary; settings writes call `recordConfigRevision` | secret redaction stops being a key-name heuristic; settings gain history/rollback |
| D9 | Parent-service inheritance stays; the missing level and list-reconcile rule are added to the resolver | sub-service settings do not silently disappear |
| D10 | `groups.apply` becomes a diff/upsert; equality is canonical (sorted, hashed), never `Array.includes` | enforced `rows` become editable and a save stops rewriting every row |

### 24.7.3 Blockers and where they are absorbed

| Finding | Absorbed by | Correction |
|---|---|---|
| B1 types disagree | S1 | §24.7.1 is the single source; docs 20–23 cite it |
| B2 `capabilities` not a leaf | S1 | move `Primitive`/`Stack`/`EnvironmentKind`; add the dependency test |
| B3 two storage answers | S2 | D1; doc 20 §20.4 corrected |
| B4 retyping `overrides` | S2 | D5; additive sub-key |
| B5 `effectiveConfig` hash churn | S4 | D3; goldens before/after must match for every existing fixture |
| B6 guard not on the write | S5–S6 | D4; the guard is a transaction precondition, not an HTTP check |
| B7 `groups.apply` replace | S2 | D10; also fixes enforced `rows` |
| H1 registry three homes | S7 | descriptor in `capabilities`, registry in `shared/traefik`, wiring in the app |
| H2 chain stored twice | S7 | D6; one aggregate, one resolver |
| H3 publish not atomic | S8 | per-tenant serialized compile; one atomic swap; a refused tenant keeps serving its last document |
| H4 `forwardAuth` SSRF | S7 | D7 permission, egress allowlist, `trustForwardHeader` always emitted, no `caOptional` |
| H5 header trust spoofing | S7 | reserved header deny-list in the kind validator |
| H6 canary not expressible | S7–S8 | widen `LaneTraefikConfig.http.services`; `weighted` renders as a service |
| H7 disable during release is a no-op | S9 | registries become late-bound; every resolution reads the current install state |
| H8 breaker disables healthy builders | S9 | per `(extension, action)` breaker with an error-rate floor, not a single failure |
| H9 redaction heuristic | S6 | D8; `settings` joins the snapshot fields |
| H10 self-approved escalation | S10 | upgrade approval requires a *different* actor holding the permission |
| M1 unbounded report | S5 | `truncated`, first 50 items plus counts |
| M2 two preview endpoints | S5 | `services.impact` is the only one; `/ingress/preview` is a sub-report |
| M3 undefined etag | S6 | D4's composite version |
| M4 registry test vs impact vectors | S2/S5 | the registry test forbids *unreachable* states, not *transient* ones |
| M5 `extra` swallows live keys | S2 | `extra` is read-only and never reaches the plan; unknown keys are reported |
| M6 sparse env rows | S2 | rows keyed by stable id, not index |
| M7 convergence availability | S10 | a `swarm-global` install needs every work-pool node; otherwise `degraded` |
| M8 mirror trust | S10 | trust roots from config, not from the mirror it fetches |
| M9 sub-service inheritance | S2 | D9 |
| M10 allow-list cannot narrow rows | S2 | narrowing rule per control kind, tested for rows/map/union |

### 24.7.4 New S0 rows

| # | Fix | Why it cannot wait |
|---|---|---|
| 0.7 | service-level settings writes answer a typed 4xx instead of appearing to save | today they vanish; every test built on them is a lie |
| 0.8 | add `service.ingress` + `settings:manage` to the authz catalogue | S7 cannot gate without it |
| 0.9 | `groups.apply` uses canonical equality, not `Array.includes` | enforced arrays are uneditable today |
| 0.10 | one `maskSettings` + `recordConfigRevision` for settings | the snapshot/rollback path must exist before S6 writes |

S0.7 and S0.9 are small and testable now; S0.8 is a catalogue change with a permission test;
S0.10 is the first consumer of the spec-driven mask, so it can land with S2 if S0 grows too
large.

### 24.7.5 Corrections carried into the other documents

- **20:** storage is D1; `overrides` is D5; the DSL gains the cross-key numeric comparison the
  inventory found missing (`health.timeout < interval`, `autoscale.min ≤ max`); `providerConfig.rootPath`,
  `buildContext`, `builderConfig.args` and `builderConfig.composeFile` are marked `no-consumer` until a
  builder applies them, so the form does not pretend they work.
- **21:** the guard is D4; severity is §24.7.1; the builder gaps the vectors found (`portMappings`,
  `volumes`, placement rows stored but unconsumed) are S3 work, not "no-op" cases.
- **22:** `ipWhiteList` still returns 403 in 3.6 (deprecated) — the product still excludes it, for
  removal-path reasons, not inertness; `stripPrefix.forceSlash` is honoured with a warning;
  `headers.sslRedirect` is silently ignored and is not offered; `circuitBreaker` has no
  `RequestCount()`; `weighted` requires widening `LaneTraefikConfig.http.services`.
- **23:** contribution ids are lowercase kebab; registries are late-bound (H7); the breaker is
  per action (H8); marketplace trust roots come from config (M8).
- **20a/21a/22a/23a** are the grounded appendices; where an appendix and a design disagree, the
  appendix's code-grounded fact wins and the design is corrected in the implementing slice.

---

## 24.8 Implementation readiness

The design set is complete. Every slice now has: a data model, an API surface, an
operator experience, an algorithm where one is needed, and grounded test vectors.

| Slice | Design | Experience | Algorithm / vectors |
|---|---|---|---|
| S1 | 20 §20.3, §24.7.1 | 20b §2 | 20a inventory |
| S2 | 20 §20.4 | 20b §1–3, §5 | 20a §9–10 |
| S3–S4 | 21 §4 | — | 21b §2–3 |
| S5 | 21 §5, §24.7.1 | 20b §4 | 21b §1–4, 21a vectors |
| S6 | 20 §20.5–6 | 20b §3–6 | 20a |
| S7 | 22 §2–5 | 22b §2–4 | 22a catalogue |
| S8 | 22 §6, §9 | 22b §5–7 | 22a matrix |
| S9 | 23 §3, §6 | 23b §2–3 | 23a manifests |
| S10 | 23 §7 | 23b §1–6 | 23a, 23b §10 |
| S11 | 21 Phase 4 | — | 21a conformance |

### 24.8.1 Contract additions the UI forces (must exist before the slice that renders them)

| # | Addition | Slice |
|---|---|---|
| U1 | `ChainEntry.enabled`; the compiler omits it and the trace says `skipped (disabled here)` | S7 |
| U2 | a disabled definition referenced by an enabled chain is a `problem`, not a skip | S7 |
| U3 | same-chain duplicate is a definition copy (`unique(chain_id, definition_id)`) | S7 |
| U4 | reserved-host and unsupported-version typed errors | S7 |
| U5 | list/detail selection in the URL (`?pane=route:<id>`, `?snapshot=<hash>`) | S8 |
| U6 | publish results per tenant even with one swapped document | S8 |
| U7 | `ipAllowList` gated on client-IP trust, not TLS | S7 |
| U8 | `ingressExplain` takes `{ sample, routeId?, view: published \| candidate }` | S8 |
| U9 | `ingressListKinds` returns per-lane availability from `CapabilityFacts` | S7 |

### 24.8.2 First five code tasks

1. **S1.1** create `packages/capabilities` with the §24.7.1 types and the DSL evaluator
   (moved from the dashboard where it exists); dependency test asserts no workspace imports.
2. **S1.2** move `Primitive`/`Stack`/`EnvironmentKind` there; re-export from
   `apps/dashboard/src/domains/topology/types.ts`; type-check both workspaces.
3. **S0.8** add `service.ingress` actions and `settings:manage` to
   `packages/auth/src/authz/definition.ts`, with the permissions test proving each role's bundle.
4. **S0.7** make service-level settings writes fail with a typed 4xx instead of a silent revert
   (the storage arrives in S2; the lie ends now).
5. **S2.1** create `service_settings` and `entities/settings/*` with `registry.spec.ts`,
   `migrate.spec.ts` and `legacy-equivalence.spec.ts` before any reader.

Each lands with its own verification; none requires a service restart except S0.8 (auth is a
package consumed at build time).

### 24.8.3 Progress

| Task | State | Verification |
|---|---|---|
| S1.1 `packages/capabilities` | done | 20 unit tests; package `bun check` 0; types + dist built; leaf package (no workspace imports) |
| S1.2 `Primitive`/`PrimitiveGroup`/`EnvironmentKind` moved | done | dashboard re-exports from capabilities; dashboard check 0 |
| S0.6 class-as-value audit | done | `DockerContainers` and `CustomSourceProviderService` now `useClass`; fleet check 0 |
| S0.8 authz additions | done | `service.ingress` (read/write) and `service:settings:manage`; note: the platform `settings` resource is NOT reused, so a project bundle cannot grant a platform capability; auth check 0, permissions spec 20/20 |
| S0.9 value-equality half | done | `containsSettingValue` in both tiers, 9 tests; array-of-rows enforcement now editable |
| S0.9 diff/upsert half | S2 | `groups.apply` still rewrites rows |
| S0.7 typed 4xx for service settings | S2 | blocked on the storage decision, which is D1 |
| S2.1 storage + registry seed | done | `service_settings` table + migration `0065`; applied to dev DB; `entities/settings` seed with 15 keys; `validateRegistry` + 4 specs; entities check 0 |
| S2.1 DSL addition | done | `compare` op (key-to-key numeric) expresses `timeout < interval`; capabilities tests still 20/20 |
| S2.5 contract + controller + BFF | done | project `serviceContract.settings` (read/patch/explain) and BFF `services.settings/patchSettings/explainSetting`; routes mounted (401 without a session, not 404); project + BFF checks 0 |
| S2.6 structured editors | done | rows (add/edit/remove, ordered move, `uniqueBy` duplicate warning), map, list, multiselect; keys with `consumer: 'none'` render "Not configurable yet" instead of an editor; union/variant still read-only |
| S2.6 settings form + page | done | `/services/:id/settings` now renders from the server read model: sections, text/number/quantity/boolean/select controls, locked/refused rows with the reason, provenance, scope switch, dirty-only save with etag; hidden keys carry `visible:false` instead of being omitted (an omitted key would look visible to an older client) |
| S2.6 client data layer | done | dashboard `domains/service-settings`: read/patch/explain hooks + `buildSettingsPatch` (only edited paths, `null` = unset, equal value dropped), registry-order `formRows` that shows a key the server omitted, issue grouping; 6 specs |
| S8.0 ingress compiler core | done | `compileIngress` in capabilities: definitions + ordered chains + routes → one Traefik document per lane, with router rule (`Host || Host` + PathPrefix), per-route chain dedupe, entry-override merge, TLS entrypoint selection, weighted services (weights must sum to 100) and deny-by-default refusals (unknown/disabled chain, unknown/disabled definition, invalid middleware, no hosts, bad split); 6 specs (60 total) |
| S6.4 group settings screen | done | the group Settings tab now reads `groups.settings.read` and writes `groups.settings.patch` with the read's etag: effective values with their source group, a lock badge, the lineage ladder, an explain trace per key, and an editor (text/number/duration/toggle/static select, JSON for map/multiselect) with "Enforce below" and per-key reset; the browser tree editor no longer writes group settings |
| S6.3 per-group ladder | done | the service read model resolves ONE layer per lineage group (root labelled `project`, the rest `group`, each with its group name/id) instead of collapsing them; `sourceLabel`/`sourceLevelId` reach the API and the form ("From Shop" rather than "From group"); capability specs still pass 10/10 |
| S6.2 group settings API | done | `groups.settings.read/patch/explain`: the full lineage ladder with per-level rows, one effective value per key with its source group and enforcing ancestor, etag-guarded `{ set, unset, enforced }` writes through `GroupStore.setSetting` (which keeps the ancestor rule), and an explain trace per level; project + BFF routes mounted (401); 5 specs |
| S7.4 placement is real | done | `runtime.placement.constraints` rows (key/operator/value, only `node.*`/`engine.*` accepted) become swarm constraint strings and `runtime.placement.strategy` chooses spread vs none; they flow through options → context → `resolvePlacement`, merged with the legacy tenant constraint and deduplicated; the preview reports a placement change as rollout; 2 new specs (23 total) |
| S7.3 ports are real | done | `runtime.port` (primary) and `runtime.ports.entries` (container/node port, tcp/udp) map to `service.port`/`service.portMappings`, resolve into `runtimeRunnerOptions.portMappings`, reach the context and BOTH runners: swarm `endpointPorts` (merged with the health port, no duplicate) and docker `ExposedPorts`/`PortBindings`; a primary-port change previews as rollout; 2 new specs (21 total in the two files) |
| S7.2 volumes are real | done | `runtime.volumes` rows (kind/source/target/readOnly, unique target) map into `builderConfig.volumeMounts`, resolve into `runtimeRunnerOptions.mounts`, reach `RuntimeDeploymentContext.mounts`, and are mounted by BOTH runners (swarm `mounts`, docker `HostConfig.Mounts`) beside the platform storage binding; the impact preview reports an added mount as rollout and a removed one as destructive; 2 new specs |
| S0.13 group offers service defaults | done | the group schema is the union of its own sections and the service registry (`Service defaults` page); group writes accept a service key as a default while still refusing typos, and the dashboard already prefers the server schema so the page needs no client release. Controls the group vocabulary lacks (rows/list/union) stay hidden rather than silently dropped |
| S0.12 group writes are validated | done | `setSetting` and a whole-tree `groups.apply` refuse a key outside the declared group schema and a duplicate `(group, key, environment)` scope before writing anything; 3 specs. The two-registry split remains (service keys are still not offerable at group level) |
| S0.11 environment overlays deploy | done | the runtime seed takes the environment kind, loads scoped and unscoped service/group rows, lets a scoped row beat an unscoped one at the same level, keeps enforced rows on top, and the trigger resolves the environment BEFORE the seed and passes its type (preview inherits the base). A per-environment value now reaches a deployment |
| S6.1 group dependency API | done | project + BFF: list/add/remove on a group and `effective` for a service (own edges + inherited ancestors, group targets expanded to their subtree, names resolved); owner-scoped like the rest of the group tree; routes mounted (401 unauthenticated); 6 resolver specs |
| S6.0 group dependencies foundation | done | `group_dependencies` table + migration `0067` (exactly-one-target check, subtree-expandable), drizzle schema, ownership; pure `resolveEffectiveDependencies` merges a service's own edges with every ancestor group's edge, expands a group target to its subtree, keeps the stricter requirement and drops self-edges; 6 specs |
| S4.5 group settings reach deploys | done | the runtime seed walks the service's group lineage, merges `group_settings` root→leaf, lets an `enforced` row win, and applies the result with the service's own values before resolving; a group value now changes what runs |
| S4.4 rolling update is real | done | 6 registry keys (parallelism, delay, order, failure action, monitor, max failure ratio) map to `builderConfig.updateConfig`, flow through `runtimeRunnerOptions` into `RuntimeDeploymentContext`, and drive swarm `updateConfig` instead of hardcoded values; the preview reports an update-shape change as `release`, not a workload rollout; registry now 32 keys |
| S4.3 stored settings reach deploys | done | `getRuntimeConfigurationSeed` now loads `service_settings` (service scope); the deployment resolver, the redeploy-status hash and the impact preview all apply them through `applySettingsToSavedService`, so a saved setting changes the workload and previews start from the real current values |
| S2.6 availability fix | done | the read model evaluates `appliesWhen` against the RESOLVED values, not an empty map; cross-key visibility (restart delay, probe fields) now works |
| S7.1 ingress schema | done | migration `0066` creates `middleware_definitions`, `middleware_values`, `middleware_chains`, `middleware_chain_entries`, `ingress_routes`, `ingress_config_snapshots` with scope XOR checks, partial uniques, RESTRICT on used definitions and one active snapshot per environment; applied to the dev DB; drizzle tables + ownership registered (also claimed the previously unowned group/service-settings tables) |
| S7.0 middleware kind registry | done | `packages/capabilities/src/middleware.ts`: 13 kinds (`digestAuth`, `cors`, `grpcWeb` added with their rules — CORS renders under `headers`, wildcard+credentials refused), each with its own zod config, cross-field rules and exact Traefik render (headers, rateLimit, inFlightReq, retry, stripPrefix, redirectScheme, compress, ipAllowList, basicAuth, forwardAuth); header-spoofing, http downgrade, CIDR and forwardAuth SSRF refusals; 8 specs |
| S5.1 merged impact report | done | BFF `settingsImpact` now composes: project tier for blocked/validation/etag/hash, runtime `settingsImpact` (bound through `runtimeImpactContract`) for the workload items; a runtime refusal falls back to the project items plus a notice. BFF check 0 |
| S4.2 runtime planner + procedure | done | `planSettingsImpact` resolves the saved service before/after through the real `resolveDeploymentRequest`, maps the resolved settings to `WorkloadArtifacts` (env masked, ports, health, resources) and diffs them; `DeploymentSettingsImpact` (procedure `POST /settings-impact`, read-access asserted) serves it; 6 specs; runtime check 0 |
| S4.1 settings → saved service | done | runtime `applySettingsToSavedService` maps the registry keys the resolver reads (replicas, CPU/memory, start command, Dockerfile path, restart policy, grace, health) onto `SavedServiceConfig`, pure and non-mutating; 7 specs |
| S5.0 impact preview | done | project `settings.impact` + BFF `settingsImpact` + "Preview impact" in the form: artifact diff (scale/rollout/recreate/route/destructive/approval), blocked validation/enforcement, stable hash; artifacts come from declared settings only (image/env/mounts/ports/routes are not registry keys yet, so it under-states) |
| S3.0 artifact diff core | done | `diffWorkloads` + `approvalItem` in capabilities compare the normalized workload (runner/image/command/replicas/resources/health/placement/mounts/ports/routes) and derive scale/rollout/recreate/route/destructive/noop; 7 specs (44 total) |
| S2.5 explain | done | the explain procedure returns the resolver's real steps (set/default/merge/skip-locked/skip-scope), with secret values omitted; 7 service specs |
| S2.4 repository + service | done | `ServiceSettingsRepository` (drizzle: ancestor walk, group settings/allows, service rows, transactional set/unset) + `ServiceSettingsService` (layers, etag, enforcement, stale conflict); 6 specs with a fake repository |
| S2.4 fix | done | validation no longer runs a check for a field the current profile hides (a compose service was refused with "Dockerfile path cannot be empty") |
| S2.3 write validation | done | `validateSettings` over registry controls + checks: unknown/no-consumer/unsupported keys, types, ranges, options, row uniqueness, cross-key checks; 6 specs (37 total) |
| S2.2 pure resolver | done | `resolveSettings` + `explainSetting` in capabilities: precedence, default-only-when-unset, merge unions, enforced locks, environment scope, narrowing issues, unknown keys; 10 specs (31 total) |

Also fixed while landing S0.8: `api-key-ceiling.spec.ts` imported its subject through a stale
relative path; the spec now imports `./api-key-ceiling`.

### 24.8.4 Where the impact adapter belongs (found while wiring the preview)

The runtime already owns the real resolver: `deployment.service.ts` loads
`runtimeConfigurationSeed.service` and calls `resolveDeploymentRequest`, and
`deployment-redeploy-status.service.ts` calls it again for the "redeploy needed" badge.

So the complete adapter is a **runtime** procedure, not a project-tier heuristic:

1. load the seed (`deploymentRepository.getRuntimeConfiguration(serviceId)`);
2. resolve once for `before`;
3. apply the proposed registry values onto a copy of `SavedServiceConfig`
   (`replicas`, `resourceLimits`, `restartPolicy`, `health*`, `builderConfig.startCommand`,
   `builderConfig.dockerfilePath`) — this mapping is the S4 compiler, reused, not duplicated;
4. resolve again for `after`;
5. map both `ResolvedDeploymentSettings` to `WorkloadArtifacts` (image, env from
   `resolveBuildInputs`, mounts/ports/health from `runtimeRunnerOptions`, routes from the lane
   compiler) and run `diffWorkloads`.

Until that lands, `services.settings.impact` (project tier) is the honest under-approximation:
it diffs the declared settings, reports `blocked` with the same validation the write uses, and
never claims a route or image change it cannot see.

### 24.8.5 State at the end of this build round

Implemented and checked (project/BFF/dashboard check 0):

- `packages/capabilities` — shared types, predicate DSL + evaluator, settings resolver,
  registry validation, artifact diff, contributions, canonical JSON.
- `service_settings` storage + migration; registry seed (15 keys) with an integrity checker.
- `ServiceSettingsService` (layers, provenance, etag, enforcement, stale conflict, explain,
  settings-based impact preview) and its repository.
- Project + BFF procedures: `settings.read`, `settings.patch`, `settings.explain`,
  `settings.impact`.
- Dashboard: read/patch/explain/preview hooks; registry-driven form with owned editors for
  text/number/quantity/boolean/select/rows/map/list/multiselect; locked/refused reasons;
  provenance; dirty-only save with etag; preview panel.
- `service.ingress` and `service:settings:manage` in the authz catalogue.
- Class-as-value defects fixed (`DockerContainers`, `CustomSourceProviderService`).

Not implemented yet: the runtime-side artifact adapter that resolves the real
`SwarmServiceSpecInput` twice (S3/S4), the middleware model (S7/S8), and the extension
platform (S9/S10). Their designs are complete; the program order is unchanged.
