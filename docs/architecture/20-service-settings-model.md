# 20 — Service settings: one registry, one value model, one compile

**Status:** target design, implementation-ready. Supersedes the field catalogues and
inheritance engines listed in §20.1; it does not supersede
[05](./05-service-anatomy.md) (module shape), [16](./16-web-data.md) (read path) or
[17](./17-console-contracts.md) (console primitives), which it follows.

**Decision in one paragraph.** One versioned, JSON-serialisable **settings registry**
declares every setting once — type, control, default, computed default, validation,
visibility predicate, inheritance mode, secret flag, environment scope, and which
provider/builder/runner/stack/primitive it applies to. One **canonical value model**
(`ServiceSettingsV1`, one `settings` column per service plus one overlay per
environment) replaces `providerConfig` + `builderConfig` + the twenty loose columns.
One **resolver** produces the effective value and its provenance for
project (root group) → group → service → environment. One **compiler** turns the
effective values into the deployment plan through typed accessors. The dashboard
renders forms from the registry with the existing UI kit; the runtime never reads the
UI's shape.

There is no second system: the group settings schema
(`packages/contracts/project/modules/group/settings-schema.ts`), the runner field
catalogue (`packages/contracts/entities/src/entities/service/runner-config-fields.ts`)
and the dashboard's local config model
(`apps/dashboard/src/domains/service-config/model.ts`) are folded into the registry and
deleted, not wrapped.

---

## 20.1 What exists today

Five declarations of "what a service can be configured with", in four vocabularies:

| Declaration | File | What it knows | What it cannot say |
|---|---|---|---|
| Provider config | `packages/contracts/entities/src/entities/service/provider-config.schema.ts` | `sourceUrl`, `branch`, `rootPath`, `dockerfilePath`, `image`, `watchPaths`, … per provider | no defaults, no visibility, no inheritance, no environment scope |
| Runner config | `packages/contracts/entities/src/entities/service/runner-config.schema.ts` | one shape per runner id (`manual`, `compose`, `orchestrator`, …) | per-runner fields are `optional()` so old rows parse; completeness lives in the wizard |
| Runner field catalogue | `packages/contracts/entities/src/entities/service/runner-config-fields.ts` | labels, kinds, `defaultValue`, `fixedValue` for a form | no predicates, no cross-field rules, no environment dimension |
| Group settings schema | `packages/contracts/project/modules/group/settings-schema.ts` (wire) + `apps/api/tier/project/src/modules/group/settings-schema/settings-schema.data.ts` (data) | controls, option sources, `requires`, `hideWhen`, modes, `appliesTo` | service-only fields; storage for a service node (see below) |
| Dashboard config model | `apps/dashboard/src/domains/service-config/model.ts` | a **different** builder vocabulary (`dockerfile \| nixpacks \| railpack \| buildpacks \| compose \| static`), validators, build plan, YAML | it is not the server's model; `normalizeBuilder()` guesses a builder from a runner id by substring |

Four defects follow, and each is the reason for a section below.

1. **A "mode" is expressed as one blob with several meanings.**
   `build.dockerfilePath` is the Dockerfile for the `dockerfile` builder and the compose
   file for the `compose` builder — one control, two meanings, chosen by a `switch` in
   `buildPlan()` / `toManifest()` (`apps/dashboard/src/domains/service-config/model.ts`) —
   while the same value is stored at rest under `providerConfig.dockerfilePath`
   (`provider-config.schema.ts`). Nothing declares which builder reads it, so nothing can
   validate it.
2. **Forms are hand-written per tab and mostly do not persist.**
   `apps/dashboard/src/domains/service-config/hooks.ts` overlays a few stored keys on a
   browser seed (the retired `readConfig()`) and saves only
   `rootPath`, `dockerfilePath`, `watchPaths`, `autoSyncEnabled` and `buildArgs` through
   `services.update`. Autoscaling, update strategy, placement constraints, volumes,
   build commands, timeouts and build resources exist only in the browser.
3. **Inheritance is implemented four times.**
   Dashboard group resolution (`apps/dashboard/src/domains/tree/settings-previews/settings.ts`,
   `apps/dashboard/src/domains/tree/schema/availability.ts`), server-side enforcement
   (`apps/api/tier/project/src/modules/group/repositories/group.repository.ts`,
   `setSetting` / `apply`), sub-service folding
   (`apps/api/tier/project/src/modules/service/services/service-effective-config/service-effective-config.ts`,
   with a "value equal to the creation default means not set" heuristic), and
   per-environment overrides (`packages/schema/src/global/project/environment.ts`,
   `service_environments.overrides` — an untyped `jsonb`).
4. **A service-level setting cannot be stored at all.**
   `group_settings.group_id` references `groups.id`
   (`packages/schema/src/global/project/group.ts`), yet the settings screen resolves
   and writes entries whose `nodeId` is a service id
   (`apps/dashboard/src/domains/tree/components/settings/use-setting-editor.tsx` →
   `setSetting(state, nodeId, …)` → `toApply()` → `groupRepository.apply()`). The wire
   schema (`groupSettingSchema.groupId = z.uuid()`) accepts it; the insert violates the
   foreign key, the whole tree save fails, and `useTree().save` swallows it
   (`.catch()` → invalidate). The "Settings" tab of a service therefore edits values that
   disappear.

The parity table (`apps/api/tier/runtime/src/modules/deployment/services/service-config-parity/service-config-parity.ts`)
is the one good idea in the current design worth keeping: every stored key must declare
whether the plan reads it. It is maintained by hand and has 30+ `pending` and `refused`
entries. §20.7 makes it generated.

---

## 20.2 Target shape

```
REGISTRY (data, one file)          packages/contracts/entities/src/entities/settings/registry.ts
   │  specs: key → control, default, defaultFrom, appliesWhen, mode, scope, checks, binding
   │  evaluator: evaluate(condition, ctx)                 …/evaluate.ts
   │  derived zod: buildSettingsSchema(profile)           …/derive-schema.ts
   ▼
VALUES                             services.settings (jsonb)      service_environments.overrides.settings
   ▼
RESOLVE                            project(root group) → group… → service → environment
   │  + provenance per path, enforcement clamp, computed defaults, visibility
   ▼
READ MODEL                         services.settings (procedure)   (BFF, one call, etag)
   ▼                               read model + registry
DASHBOARD                          generic form, existing kit, bespoke editors by exception
   ▼
COMPILE                            runtime settings compiler
   │  typed accessors, required-key failures, declared bindings
   ▼
PLAN                               source · builder · runner · runtimeRunnerOptions · lifecycleCommands
```

Invariant: **the registry is the only place a key is declared**, and a key that no
consumer reads cannot be added — its `binding` must say `consumer: 'none'` with a reason
and the writer refuses it, exactly as `refused` does today.

---

## 20.3 The registry

**Normative corrections** (`24-extensibility-program.md` §24.7):

- The predicate DSL, `SettingSpec`, `CapabilityFacts` and the shared unions live in
  `packages/capabilities` (D2); this package keeps the concrete `SETTING_SPECS` and re-exports
  the DSL. `Primitive`/`Stack`/`EnvironmentKind` move out of the dashboard into capabilities.
- The op set includes cross-key numeric comparisons (`gt`, `gte`, `lt`, `lte`) and a
  `requires` edge, because two real product rules cannot be expressed today:
  `health.timeoutSeconds < health.intervalSeconds` and
  `autoscale.minReplicas <= autoscale.maxReplicas` (`20a-settings-inventory.md` §9(d)).
- A spec whose `binding.consumer` is `'none'` is not a setting: it is listed read-only with
  the reason and the writer refuses it. The inventory marks the current offenders
  (`providerConfig.rootPath`, `buildContext`, `builderConfig.args`, `builderConfig.composeFile`)
  — they stay visible only after a consumer exists, or become `extra`.

### 20.3.1 Files

All in `packages/contracts/entities/src/entities/settings/` (the lowest layer, no
dependency on a service contract, importable by the project service, the runtime and the
dashboard):

| File | Contents |
|---|---|
| `condition.schema.ts` | the serialisable predicate DSL (`settingConditionSchema`, scope, ops) |
| `control.schema.ts` | control union incl. `rows`, `secret-ref`, `quantity`; option sources |
| `spec.schema.ts` | `settingSpecSchema`: one key, `rowsSchema`, `checkSchema`, `bindingSchema` |
| `registry.ts` | `SETTING_SPECS` — the data, the only declaration of a key |
| `registry.schema.ts` | `settingsRegistrySchema` (wire) + `profileSchema` |
| `evaluate.ts` | `evaluate`, `availabilityOf`, `optionsOf`, `issuesOf` — pure, no React, no I/O |
| `defaults.ts` | `resolveDefault(spec, ctx)` and the named functions `computed.ts` may call |
| `derive-schema.ts` | `buildSettingsSchema(profile)` — the canonical zod, derived |
| `canonical.schema.ts` | `serviceSettingsSchema` (envelope), `settingsOverlaySchema`, section types |
| `migrate.ts` | `migrateLegacySettings(row)`, `migrateSettings(value, toVersion)` |
| `index.ts` | re-exports |

`packages/contracts/project/modules/group/settings-schema.ts` keeps its exports as
re-exports of `condition.schema.ts` / `spec.schema.ts` so the group contract and the
project service compile unchanged in phase 0; the file becomes four `export *` lines.

### 20.3.2 One spec

```ts
// shape, not a copy of the file
type SettingSpec = {
  key: string                         // dotted: '<section>.<path>', e.g. 'runtime.replicas'
  section: SettingSectionId
  label: string; hint: string
  control: SettingControl
  mode: 'override' | 'default' | 'merge'
  scope: 'service' | 'environment'    // can an environment overlay set it?
  enforceable: boolean                // may a group lock it?
  secret?: boolean                    // stored as a reference, never echoed
  appliesTo: ('group' | 'service')[]
  appliesWhen?: Condition             // hidden when false on this node
  requires?: Condition                // shown-but-disabled with a reason
  requiresReason?: string
  optionRules?: { value: string; availableWhen: Condition; reason: string }[]
  variants?: string[]                 // spec keys that are cases of this variant key
  default?: JsonValue
  defaultFrom?: ComputedDefault
  checks?: Check[]                    // see 20.3.7
  supports?: { runners?: RunnerId[]; builders?: BuilderId[]; stacks?: string[]; primitives?: Primitive[] }
  binding: Binding                    // see 20.7
  order?: number                      // computed defaults may only read a lower order
}
```

### 20.3.3 Predicates

The DSL is a closed, JSON-serialisable union. It is **the same evaluator on both
sides**: the server imports `evaluate()` from entities, and the dashboard imports the
same module, so a rule cannot mean two things. This replaces the split between
`apps/dashboard/src/domains/tree/settings-previews/settings.ts` (resolve) +
`apps/dashboard/src/domains/tree/schema/availability.ts` (visibility, browser) and the ad-hoc checks in
`apps/api/tier/project/src/modules/service/services/service-config-validation/service-config-validation.ts`
(server).

| Op | Meaning |
|---|---|
| `{ all: [] }`, `{ any: [] }`, `{ not: c }` | boolean composition |
| `{ op: 'eq' \| 'ne', key, value }` | deep equality on the **resolved** value of `key` |
| `{ op: 'in', key, values }` | membership |
| `{ op: 'set' \| 'unset', key }` | presence of an own/effective value |
| `{ op: 'truthy' \| 'falsy', key }` | boolean coercion (`1`, `'true'`, `[]` is false) |
| `{ op: 'lt' \| 'lte' \| 'gt' \| 'gte', key, value }` | numeric comparison |
| `{ op: 'matches', key, pattern }` | RE2-safe regex; used for paths, cron, image refs |
| `{ op: 'count', key, cmp, value }` | length of an array or map (rows editors) |
| `{ op: 'same', keys: [a, b] }` | cross-field equality without repeating a literal |
| `{ op: 'requires-key', key, when: Condition }` | "key must be set when `when` holds" — validation only |
| `{ op: 'env-kind', values }`, `{ op: 'runner', values }`, `{ op: 'builder', values }`, `{ op: 'stack', values }`, `{ op: 'primitive', values }`, `{ op: 'provider', values }` | profile tests; the profile comes from the resolved service, never from the form |
| `{ op: 'has-provider', provider }`, `{ op: 'is-group', value }`, `{ op: 'is-service', value }` | context tests already used by `apps/api/tier/project/src/modules/group/settings-schema/settings-schema.data.ts` (`domainSet`, `isBoundary`, `optionRules`) |

`scope` on a condition stays as it is today (`self` \| `ancestors` \| `descendants`) so
the group screens keep working; service specs use `self` and `ancestors`.

Rules that reference a key must reference a **declared** key and may only reference a
lower `order` from `defaultFrom` (cycle check in `registry.spec.ts`).

### 20.3.4 Unions and `oneOf`

Variants are not a second schema mechanism. A variant key is an ordinary `select`, and
the cases are ordinary specs whose `appliesWhen` names the value:

```ts
'source.kind':            { control: select(['git', 'image']), default: 'git', … }
'source.repositoryUrl':   { appliesWhen: { op: 'eq', key: 'source.kind', value: 'git' }, … }
'source.image':           { appliesWhen: { op: 'eq', key: 'source.kind', value: 'image' }, … }
```

`buildSettingsSchema(profile)` turns the `variants` list into a discriminated union on
that key, so an invalid combination is a parse error with the case's path rather than a
hand-written `superRefine`. This is exactly what `providerConfigSchemaById` /
`runnerConfigSchemaById` do today with two hand-maintained records
(`provider-config.schema.ts`, `runner-config.schema.ts`); the records become derived.

### 20.3.5 Rows

Arrays of structured rows are a first-class control, because the product already needs
them and today expresses them as `Record<string,string>` or `string[]`:

```ts
type RowsControl = {
  type: 'rows'
  fields: { key: string; label: string; control: SettingControl; required?: boolean }[]
  min?: number; max?: number
  /** Rows keep identity across edits so a form does not lose focus. */
  identity: 'id' | string
  uniqueBy?: string[]          // e.g. ['key'] for build args, ['mountPath'] for volumes
}
```

Uses: `build.args` (replaces `buildArgs: z.record(string,string)`), `runtime.volumes`
(replaces `volumeMounts: string[]` **and** `volumes: ServiceVolume[]`), placement
constraints (`Constraint[]` in the dashboard model), build secrets, port mappings.
`issuesOf()` returns issues keyed by `rows[i].field`, which is what the row editor
needs; unique-key errors attach to the second duplicate, not the first.

### 20.3.6 Defaults

`default` is a constant. `defaultFrom` is a **named** operation so the whole registry
stays data and a migration can replay it:

| `defaultFrom` | Example |
|---|---|
| `{ op: 'sibling', key }` | `runtime.health.port` ← `runtime.port` |
| `{ op: 'primitive', map }` | `runtime.replicas` ← `{ database: 1, webapp: 2, job: 0 }` |
| `{ op: 'runner', map }` | `network.networkMode` ← `{ compose: 'overlay', manual: 'bridge' }` |
| `{ op: 'stack', map }` | `build.builder` ← `{ compose: 'compose', static: 'static' }` |
| `{ op: 'env-kind', map }` | `release.retention.maxImages` ← `{ production: 10, preview: 2 }` |
| `{ op: 'fn', id }` | `health.path` ← `'/health'` only when `runtime.runner !== 'worker-runtime'` (function `web-health-default` in `defaults.ts`) |

`fn` ids are a closed set in `defaults.ts` (`web-health-default`,
`compose-project-name`, `image-from-branch`). No user-authored expressions, no `eval`.
Computed defaults are evaluated **after** inheritance, so they may read a resolved
sibling, and only for keys nobody set.

### 20.3.7 Validation

One `Check` type, reusing `Condition`, because "hide this field when X" and "reject this
value when X" are the same predicate with a different consequence:

```ts
type Check =
  | { code: string; message: string; when: Condition }                       // fails on this spec's own key
  | { code: string; message: string; path: string; when: Condition }          // fails on another key
  | { code: 'required'; message?: string; when: Condition }
  | { code: 'unique'; message: string; by: string[] }                        // rows
  | { code: 'exactly-one'; message: string; among: string[] }
```

Concrete rules from the product, each of which today lives in a different place:

| Rule | Today |
|---|---|
| health timeout < interval | `runnerProblems()` in `apps/dashboard/src/domains/source/models/runner.ts` (browser only) |
| memory limit ≥ memory reservation, cpu likewise | `validateLimits()` in `apps/dashboard/src/domains/service-config/model.ts` (browser only) |
| rolling update: `maxSurge + maxUnavailable ≥ 1` | `validateRuntime()` in the same file (browser only) |
| build argument names unique and `/^[A-Za-z_][A-Za-z0-9_]*$/` | `validateBuild()` in the same file; server accepts any `z.record` key |
| release command: no control characters, ≤ 4096 | `releaseCommandSchema` in `runner-config.schema.ts` (server only) |
| path traversal refused in `rootPath` / `dockerfilePath` / `outputDirectory` | `badPath()` in the browser model; server accepts `../` |
| a DB primitive is never scaled to zero | `PRIMITIVES[].defaultReplicas` in `apps/dashboard/src/domains/topology/core/types.ts` |

Each becomes one `Check` on the owning spec, so the same message reaches the browser
instantly and the API on save.

### 20.3.8 Derived zod, and why

`buildSettingsSchema(profile)` walks `SETTING_SPECS`, keeps the specs whose
`appliesWhen`/`supports` hold for the profile, and emits a `.strict()` object per section
plus the variant unions. Three uses:

1. the owner boundary (`svc-project`) parses a write with it — one validator, not
   `providerConfigSchemaById` + `runnerConfigSchemaById` + column checks;
2. the runtime parses the stored envelope again before compiling (a legacy row must not
   widen a plan — same reason `deployment-request-resolution.ts` re-parses
   `processes`/`portMappings` today);
3. `registry.spec.ts` asserts the derived schema accepts every fixture the hand-written
   schemas accept, and rejects the same, before any of them is deleted.

The derived schema is generated once per profile and memoised by a stable profile key
(`provider|builder|runner|stack|primitive`).

---

## 20.4 Canonical value model

### 20.4.1 One envelope

```ts
type ServiceSettingsV1 = {
  version: 1
  sections: {
    source: { providerId, kind, repositoryUrl?, branch?, rootPath?, buildContext?, image?, providerAppId?, authSecretRef?, watchPaths?, previewBranches? }
    build:  { builder, dockerfilePath?, composeFile?, installCommand?, buildCommand?, outputDirectory?, args: Row[], buildSecrets: string[], cache: boolean, timeoutMinutes: number, cpu: number, memoryMiB: number }
    runtime:{ runner, startCommand?, args: string[], replicas: number, strategy, gracefulShutdownSeconds, restart: { condition, maxAttempts?, delaySeconds? }, resources: { cpuCores?, cpuReservationCores?, memoryMiB?, memoryReservationMiB? }, autoscale?, update? }
    health: { enabled: boolean, kind: 'http'|'tcp'|'command'|'none', path?, scheme?, method?, host?, port?, intervalSeconds, timeoutSeconds, retries, startPeriodSeconds, expectedStatus?, expectedText?, command? }
    release:{ preDeployCommand?, postDeployCommand?, lifecycleCommandTimeoutSeconds?, retention?: {…} }
    network:{ networkMode, portMappings: Row[], secretRefs: string[], volumes: Row[] }
    placement?: { constraints: Row[] }
  }
  /** Keys the running build does not know. Preserved on read, never compiled. */
  extra?: Record<string, JsonValue>
}
```

Section membership follows the meaning, not the old column: `builderConfig` splits into
`build` (what builds the image) and `runtime` (how it runs). `providerConfig` becomes
`source`. The loose columns `restartPolicy`, `replicas`, `resourceLimits`,
`healthCheck*`, `deploymentRetention` move into `runtime`/`health`/`release`.

The canonical model is **typed**, not the legacy strings: CPU in cores, memory in MiB,
durations in seconds, quantities as numbers. `migrate.ts` converts the legacy
`"512m"` / `"0.5"` strings (`parseMemoryBytes`, `parseCpuCount` in
`apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution/deployment-request-resolution.ts`)
once, at the boundary; the compiler emits `RuntimeRunnerOptions` numbers directly and
those two parsers are deleted in P3.

The `dockerfilePath` collision of §20.1.1 is resolved by giving each meaning its own key:
`build.dockerfilePath` is only a Dockerfile, `build.composeFile` is only a compose file.
The single legacy `providerConfig.dockerfilePath` migrates to one of them based on the
stored builder and records a warning when the old value could have meant either.

### 20.4.2 One table, one additive overlay

**Superseded decision.** `24-extensibility-program.md` §24.7.2 (D1) keeps the row model for
service values too: `group_settings` cannot hold them (its `group_id` is an FK to `groups`),
and a column in `services` would make every write rewrite one document while a single key
change must stay sparse and attributable. Storage is therefore:

| Level | Storage | Written by |
|---|---|---|
| platform defaults | `registry.ts` (`default`, `defaultFrom`) | nobody |
| project | the root group's rows (a project is one top-level group — `packages/schema/src/global/project/group.ts`) | `groups.setSetting` |
| group | `group_settings` + `group_setting_allows` (unchanged) | `groups.setSetting` |
| service | **new** `service_settings` (`scope`, `owner_id`, `key`, `env_kind`, `value`, `version`) | `services.patchSettings` |
| environment | `service_environments.overrides.settings` (an **additive** sub-key; the existing fields stay — D5) | `services.patchEnvironmentSettings` |

The unique index is `(scope, owner_id, key, coalesce(env_kind, '*'))`; `scope` is
`service` today and leaves room for a future owner kind without a second table. A sparse
read is one indexed query, and provenance compares the four layers.

Migration in `packages/schema/migrations/global/` (generated with
`bun --cwd packages/schema run db:global:generate`): create `service_settings`, add
`settings` to `service_environments.overrides` without removing any existing key, and keep
every legacy column until phase 4. `overrides` is **not** retyped: the exposed
`serviceEnvironmentLinkInputSchema` is a public contract (D5).

### 20.4.3 Versioning, unknown keys, secrets

- `version` is the envelope's, not the row's. A reader accepts `version <=
  CURRENT_VERSION`, runs `migrateSettings` in memory, and never writes the old shape
  back. A writer always persists `CURRENT_VERSION`. `settings_version` on the column is
  the *schema* version last written, so a backfill can find rows that need rewriting
  without parsing them.
- **Unknown keys are preserved, not rejected.** On read, any path the current registry
  does not declare moves to `extra` with its value, and the read model lists it under
  `hidden` with reason `unknown`. This is what makes a dashboard older than the server
  safe: it renders what it knows and does not erase what it does not. On write, an
  unknown key is refused (`unknown_key`) — a client may not smuggle data in.
- `secret: true` specs store a reference `{ kind: 'secret-ref', ref }`, never a literal.
  The read model returns `{ set: true, masked }`. A literal is refused at the boundary
  (`secret_literal`), which is what `secretEnvironmentVariables`
  (`packages/contracts/entities/src/entities/service/service.schema.ts`) does for env
  vars today.

### 20.4.4 Migration of old shapes

`migrateLegacySettings({ providerId, providerConfig, builderId, builderConfig, …columns })`
is a pure function in `migrate.ts`, one branch per legacy runner id, and it is
**consumer-driven**: a legacy key is mapped only if the registry declares a `binding`
for it. Keys the parity table marks `pending` or `refused` today
(`authSecretRef`, `composeContent`, `composeFile`, `profiles`, `declaredServices`,
`subServices`, `autoDeploySubtree`, `previewScope`, static-runner fields) land in
`extra` with a `warning` in the migration report — they are not given a consumer by the
migration. `legacy-keys.spec.ts` cross-checks the map against `serviceObjectShape`
(`service.schema.ts`), `providerConfigSchemaById` and `runnerConfigSchemaById`, so a new
column without a migration is a test failure.

---

## 20.5 Inheritance and explainability

### 20.5.1 Order and modes

Resolution walks specificity upward-only:

```
registry default
  → project = root group
  → each group below it, root → leaf
  → service.settings
  → environment overlay          (only spec.scope === 'environment')
  → computed default             (if still unset, reads only resolved siblings)
  → enforcement clamp            (an enforced group value wins over everything below)
```

Modes keep the existing vocabulary (`override`, `default`, `merge`) from
`settingKeyModeSchema`:

- `override`: the most specific value wins (nearest layer).
- `default`: same resolution, but the value is a *suggestion*: it is not shown as "this
  service's value", and a later service edit replaces it without a conflict.
- `merge`: fold root → leaf. Arrays union by value, maps merge by key. A lower layer may
  add, never remove — the rule `keepsValue()` enforces in
  `apps/api/tier/project/src/modules/group/repositories/group.repository.ts` for enforced
  settings today.

`scope: 'service'` keys ignore the environment overlay and are labelled "same in every
environment". `scope: 'environment'` keys are the ones the instance lens may change:
replicas, resources, health, release commands, volumes sizes, autoscaling.

### 20.5.2 Enforcement stays where it is, but is evaluated once

The group tables already carry `enforced` and `env_kind`
(`group_settings`, `group_setting_allows`). Their semantics do not change. What changes
is **who decides**: today the browser resolver computes `locked`/`enforcedBy`
(`apps/dashboard/src/domains/tree/settings-previews/settings.ts`, `Resolved`) and the repository
re-checks a subset on write (`setSetting`, `apply`). After this design both call the same
`resolveSetting()` from entities; the server's answer is authoritative and the browser's
copy is a preview cache. A write whose result would loosen an enforced value fails with
`enforced` and names the level.

### 20.5.3 Explainability

```ts
type Provenance = {
  source: 'default' | 'computed' | 'project' | 'group' | 'service' | 'environment'
  levelId?: string; levelName?: string          // group / environment id + label
  locked: boolean
  enforcedBy?: { levelId: string; levelName: string }
  layers: { source: Provenance['source']; levelId?: string; levelName?: string; value: JsonValue }[]
  /** Keys this value was computed from, for a computed default. */
  derivedFrom?: string[]
}
```

`resolveSetting(key, ctx)` returns `{ key, value, provenance, availability, issues }`.
The read model ships `provenance` for every visible key, so "why is this value this?"
is a lookup, not a re-derivation. The existing ladder UI
(`apps/dashboard/src/domains/tree/components/settings/ladder-popover.tsx`,
`provenance-chip.tsx`, `describe-state.ts`) keeps its rendering and reads the server's
`layers`; it stops calling `resolveSetting` against the local tree for anything the read
model already answered.

---

## 20.6 Dashboard: one generic form, bespoke editors by exception

### 20.6.1 Generic renderer

New domain `apps/dashboard/src/domains/service-settings/`:

| File | Role |
|---|---|
| `schema.ts` | `useSettingsRegistry()` — reads `services.settingsSchema`, falls back to the `SETTING_SPECS` constant imported from entities (the *same* module, not a second copy; today's fallback is `apps/dashboard/src/domains/tree/schema/default-schema.ts`, a hand-ported duplicate) |
| `use-service-settings.ts` | query + patch mutation with optimistic rows and `etag` |
| `form.tsx` | groups specs by `section`, applies `availabilityOf`, renders rows |
| `rows-editor.tsx` | the `rows` control: add/remove/reorder, per-row issues, `uniqueBy` |
| `patch.ts` | draft → `{ set, unset }` diff, so a save sends only edited paths |

It reuses the controls that already exist:
`apps/dashboard/src/domains/tree/components/settings/value-control.tsx` (toggle, select,
multiselect, number, duration, text, map), `apps/dashboard/src/domains/tree/components/settings/value-editor.tsx` (popover vs sheet),
`apps/dashboard/src/domains/service-config/components/fields.tsx` (`NumberField`, `QuantityField`,
`useDraft`, `UnsavedBar`), and the kit's `Field`, `FormSheet`, `FormSaveBar`,
`DecisionDialog` from `@deployer/ui/dashboard` per
[17](./17-console-contracts.md) §4. Nothing new is invented visually; the new part is
that the field list comes from the registry instead of a JSX block.

The instance lens is chosen once per page (existing component
`apps/dashboard/src/app/(app)/services/[serviceId]/_components/instance-scope.tsx`), not
per row. A `scope: 'service'` row is disabled in an environment instance with the reason
"same in every environment"; a `scope: 'environment'` row shows the inherited service
value struck through beside the environment value.

### 20.6.2 What stays bespoke, and why

| Screen | File | Why not a registry field |
|---|---|---|
| Variables and secrets | `apps/api/tier/project/src/modules/service/services/env-secrets/env-secrets.ts`, `apps/dashboard/src/app/(app)/services/[serviceId]/_components/variables-view.tsx` | A map whose values are write-only and replaced per key, with `build\|runtime\|both` scope and an audit trail. The form is a table with its own save contract; the registry links to it (`variables.vars` kind `map`, `valueKind: 'secret-ref'`) rather than re-implementing it |
| Domains | `packages/contracts/project/modules/domain/**`, `attachDomain`/`detachDomain` in `packages/contracts/bff/modules/services/services.ts` | A state machine (DNS record, verification token, primary, base path) over `service_domain_mappings`, not a value |
| Ports, bindings, exposure | `packages/schema/src/global/project/group.ts` (`servicePorts`, `serviceBindings`), `apps/dashboard/src/domains/tree/network/exposure.ts` | Relational: a port's reach is a distance up the tree; a binding names another service's port |
| Compose / orchestrator sub-services | `.../services/[serviceId]/components/page.tsx`, `builderConfig.subServices` | The children are real service rows; the list is a read model, not an editable array |
| Config-as-code / manifest / revisions | `apps/dashboard/src/app/(app)/services/[serviceId]/history/_components/manifest/manifest-tab.tsx`, `packages/contracts/project/modules/manifest/**`, `apps/api/tier/project/src/modules/config-history/**` | A document editor and its diff; when it writes, it writes through the same settings PATCH |
| Storage volumes backend choice | `apps/api/tier/runtime/src/modules/deployment/storage/**` | Provider-selected behaviour, not a scalar |
| Provider / registry / DNS pickers | `apps/dashboard/src/domains/tree/schema/use-schema-context.ts` | Choices come from connected providers at read time; the registry names the source, the read model carries the resolved options |

The rule: **a field is a registry field unless the thing it edits is another
aggregate.** Those aggregates keep their routes (`/services/:id/variables`,
`/services/:id/ports`, `/projects/:id/manifest`) and the settings page links to them.

---

## 20.7 Compile to a deployment plan

### 20.7.1 One compiler

The runtime's settings compiler:

```ts
export type CompiledServicePlan = {
  source: DeploymentTriggerSource
  builder: DeploymentBuilderKind | null
  runner: RuntimeRunnerKind | null
  runtimeRunnerOptions: RuntimeRunnerOptions | null
  lifecycleCommands: DeployLifecycleCommands | null
  effectiveConfig: Record<string, unknown>   // what the sealed manifest records
  consumed: ServiceSettingKey[]
  warnings: { key: ServiceSettingKey; code: string; message: string }[]
}

export function compileServiceSettings(input: {
  settings: ServiceSettingsV1
  profile: SettingsProfile        // provider/builder/runner/stack/primitive resolved from ids
  dynamicSource?: DeploymentTriggerSource
}): CompiledServicePlan
```

It becomes the body of `resolveDeploymentRequest` in
`apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution/deployment-request-resolution.ts`,
replacing `resolveBuilderAndRunner`, `resolveSource` and `resolveRuntimeRunnerOptions`.
The exported entry point keeps its contract — the saved service is the only input; the
client may name a dynamic ref (branch, commit, PR, upload) and nothing structural
(cf. the DEPLOY-002 comment at the top of that file) — but it is handed `settings`
instead of `providerConfig` + `builderConfig` + the loose columns.

### 20.7.2 Typed accessors

```ts
// the runtime's typed settings accessors
export function setting<K extends ServiceSettingKey>(s: ServiceSettingsV1, key: K): SettingValue<K>
export function requireSetting<K extends ServiceSettingKey>(s: ServiceSettingsV1, key: K): NonNullable<SettingValue<K>>
```

`ServiceSettingKey` is `keyof typeof SETTING_SPECS` and `SettingValue<K>` is a mapped type
over the spec's control, so a typo is a compile error and a value's type follows its
control. `requireSetting` fails with `RuntimeInvalid` naming the key and the reason —
replacing today's silent degrade (`stringField(builderConfig, 'startCommand')` returns
`null` for a wrong type and the plan quietly loses the command).

The runtime reads exactly three things: the service row, the environment row, and the
registry. It does not import the dashboard, the group resolver or the BFF view types.

### 20.7.3 Bindings replace the hand-kept parity table

Every spec declares where its value goes:

```ts
type Binding =
  | { consumer: 'plan'; to: 'runtimeRunnerOptions.replicas' | 'effectiveConfig.healthCheck.path' | … }
  | { consumer: 'deploy-other'; to: 'build inputs' | 'trigger policy' | 'retention' | 'routing' }
  | { consumer: 'project'; to: 'masking' | 'identity' | 'hierarchy' }
  | { consumer: 'none'; reason: string }
```

`service-config-parity.spec.ts` becomes three assertions over the registry:
every key has a binding; every `consumer: 'plan'` key appears in the compiled plan of at
least one profile fixture; every `consumer: 'none'` key is refused by the writer. The
400-line `SERVICE_CONFIG_PARITY` record and its `pending`/`refused` prose
(`service-config-parity.ts`) are deleted; the *guarantee* is kept and made mechanical.

A preview endpoint makes the compiler visible and removes the dashboard's second
implementation (`buildPlan()` in `apps/dashboard/src/domains/service-config/model.ts`):
`GET /services/:serviceId/compiled-plan?environmentId=` returns `{ plan, planHash,
compilerVersion, warnings }`. The Build tab's "what will run" panel renders it instead of
recomputing a plan from the browser seed.

---

## 20.8 API surface

All public procedures are BFF procedures in `packages/contracts/bff/modules/services/services.ts`
(router `servicesContract`), implemented in
`apps/api/tier/bff/src/modules/services/services.controller.ts`; the owner is
`svc-project`, contract `packages/contracts/project/modules/service/settings.ts`
(mounted as `service.settings` in `packages/contracts/project/modules/service/index.ts`),
service `apps/api/tier/project/src/modules/service/services/service-settings/service-settings.service.ts`.

| Procedure | HTTP | Returns | Notes |
|---|---|---|---|
| `services.settingsSchema` | `GET /services/settings/schema` | `settingsRegistryViewSchema` | `{ version, sections, specs, profileKeys }`; cacheable, `staleTime: Infinity` |
| `services.settings` | `GET /services/:serviceId/settings?environmentId=` | `serviceSettingsViewSchema` | one call: resolved values, own values, overlay, provenance, availability, resolved options, issues, etag |
| `services.patchSettings` | `PATCH /services/:serviceId/settings` | `serviceSettingsViewSchema` | optimistic (`baseEtag`), `dryRun` |
| `services.patchEnvironmentSettings` | `PATCH /services/:serviceId/environments/:environmentId/settings` | `serviceSettingsViewSchema` | same body; `scope: 'service'` keys refused |
| `services.explainSetting` | `GET /services/:serviceId/settings/explain?key=&environmentId=` | `settingProvenanceSchema` | for the reason popover when the page is not loaded |
| `services.compiledPlan` | `GET /services/:serviceId/compiled-plan?environmentId=` | `compiledServicePlanSchema` | §20.7.3 |
| `services.update` (existing) | `PATCH /services/:serviceId` | `projectAckSchema` | keeps working: `providerConfig`/`builderConfig` are translated into a settings patch (`legacy-patch.ts`), and the read model reports the translated keys as deprecated |

### 20.8.1 PATCH semantics

Explicit set/unset of dotted registry keys — not a silent deep merge of two blobs (which
is what `apps/api/tier/bff/src/modules/projects/services/projects-write.service.ts`
does today with `{ ...stored, ...patch }`, so a field the screen omitted can never be
cleared):

```ts
type SettingsPatch = {
  baseEtag?: string
  dryRun?: boolean
  set?: Record<ServiceSettingKey, JsonValue>   // dotted key → value
  unset?: ServiceSettingKey[]                  // delete; the value falls back to inheritance
}
```

- A key in neither list is untouched.
- `null` inside `set` is refused (`use unset`), so "clear" has one spelling.
- Arrays are replaced wholesale; row identity lives in the array (`identity: 'id'`), so
  the editor can keep focus and React keys without a merge protocol.
- A patch is validated **after** being applied to the stored document and resolved, so a
  cross-field rule sees the resulting value, not the fragment. `dryRun` returns the read
  model and writes nothing.
- Etag conflict → `CONFLICT` with `code: 'stale_etag'` and the current etag; the client
  refetches and re-applies.
- Old shape compatibility: a `providerConfig`/`builderConfig` write is translated by
  `migrateLegacySettings` into `set` paths; a legacy key without a binding is refused
  with the parity reason, which is what `service-config-write.ts` and
  `service-config-refusals.ts` do today.

### 20.8.2 Validation error shape

Failures are the existing `validation` domain error kind
(`packages/contracts/entities` / `docs/architecture/effect-orpc-conventions.md` §3), so
they map to `BAD_REQUEST` without a new transport:

```ts
type SettingsInvalidData = {
  code: 'settings_invalid'
  etag: string
  issues: {
    path: string                      // 'runtime.health.timeoutSeconds'
    key: ServiceSettingKey | string
    code: 'unknown_key' | 'not_editable' | 'enforced' | 'requires'
        | 'check_failed' | 'option_unavailable' | 'variant_mismatch'
        | 'secret_literal' | 'row' | 'scope'
    message: string
    condition?: Condition             // the predicate that failed
    conditionPath?: string            // 'all[2]' inside that predicate
    enforcedBy?: { level: 'group'; id: string; name: string }
    rowIndex?: number
    hint?: string
  }[]
}
```

`condition` + `conditionPath` are what make the error actionable: the form can highlight
the exact row, show "because `runtime.update.strategy` is `rolling`", and offer the fix
without re-deriving the rule. Secrets and `cause` never appear; a failing `secret: true`
field reports only `set`/`not set`.

---

## 20.9 Migration phases

Each phase is shippable and reversible. The registry is the hinge: it exists and is
proven equivalent **before** anything reads it.

| Phase | Change | Exit criterion |
|---|---|---|
| **P0 — declare** | add `entities/settings/*` (schema, DSL, evaluator, defaults, `migrate.ts`); move the group wire types there and re-export; create `service_settings` + add `overrides.settings` (additive, no reader) | `registry.spec.ts` and `migrate.spec.ts` green; `buildSettingsSchema` accepts/rejects the same fixtures as `providerConfigSchemaById` + `runnerConfigSchemaById` (`legacy-equivalence.spec.ts`) |
| **P1 — dual-read** | backfill `service_settings` lazily on read from legacy columns; reads prefer `settings`, fall back to the legacy projection; writes dual-write (settings + the legacy projection through the *same* function); the dashboard's service Settings tab switches to `services.settings` (fixes the FK defect) | backfill report: every legacy key is either mapped or listed in `extra` with a warning, none dropped; `legacyProjection(settings)` parses with the old schemas for every fixture |
| **P2 — switch writers** | `services.patchSettings` / `patchEnvironmentSettings` become the only writers; `services.update` translates; `groups.apply` stops carrying service-node settings (contract: `groupSettingSchema.groupId` must be a group id); enforcement is enforced server-side on write | `service-settings-write.spec.ts` and `settings-enforcement.spec.ts` green; no stored key has `consumer: 'none'` |
| **P3 — switch runtime** | `resolveDeploymentRequest` reads `settings` only, with `compileServiceSettings` as its body; bindings replace `SERVICE_CONFIG_PARITY`; `services.compiledPlan` replaces the dashboard `buildPlan()` | `deployment-contract-parity.spec.ts` unchanged; `compile-service-settings.spec.ts` covers every `consumer: 'plan'` binding; `service-config-parity.spec.ts` is generated |
| **P4 — delete** | drop legacy columns; delete `runner-config-fields.ts`, `settings-schema.data.ts`, `domains/tree/schema/default-schema.ts` + `domains/tree/core/catalog.ts` KEYS, the validators in `domains/service-config/model.ts` (keep display helpers: `formatMiB`, `lineDiff`, `toYaml`, `simulateScaling` if still used) | repo-wide grep for the deleted symbols is empty; `bun check` green |

Backwards compatibility:

- a stored service row never becomes unreadable: readers migrate in memory, writers write
  the current version;
- a running dashboard older than the server keeps working for every control it knows,
  and preserves the rest in `extra` (§20.4.3);
- the old CLI path (`services.update` with `providerConfig`) keeps working until the CLI
  is moved; it is the one alias we deliberately keep for one release window;
- the legacy projection is generated from settings by one function, never accepted as
  divergent input, so dual-write cannot drift. A spec asserts
  `legacyProjection(settings)` parses with the *old* schemas for every fixture.

---

## 20.10 Acceptance tests

Unit (Vitest, colocated as the repo does today):

| File | Asserts |
|---|---|
| `packages/contracts/entities/src/entities/settings/settings-registry.spec.ts` | every spec has a section/label/control/binding; no duplicate key; every condition references a declared key; no `defaultFrom` cycle (`order`); every declared runner is executable per `SERVICE_RUNNER_EXECUTIONS` (`executor-registry.ts`), so a spec cannot target a runner PROJ-041 refuses; every `fn` default id is registered |
| `.../evaluate.spec.ts` | truth table for every op; `same`/`count`/`matches`; `availabilityOf` returns hidden vs disabled with the right `because` and reason; the same fixture evaluated by the dashboard's selection code yields identical hidden/disabled sets (imports the one evaluator) |
| `.../legacy-equivalence.spec.ts` | the derived schema accepts every fixture the hand-written schemas accept and rejects the same inputs |
| `.../migrate.spec.ts` | every legacy fixture (including `service-config-defaults.ts` outputs) migrates to V1; `legacy-keys.spec.ts` finds every key of `serviceObjectShape` + provider/runner schemas |
| `apps/api/tier/project/src/modules/service/services/service-settings-write.spec.ts` (planned) | patch set/unset semantics; unknown key → `unknown_key`; `scope: 'service'` refused on the env route; enforced value → `enforced` with `enforcedBy`; stale etag → conflict; `dryRun` writes nothing; row uniqueness attaches to the second row |
| `.../service-settings.resolve.spec.ts` | layer order project → group → service → env; `merge` unions arrays and maps; computed default reads only resolved siblings; `scope: 'service'` ignores the overlay; provenance lists every layer and `locked` |
| `.../settings-enforcement.spec.ts` | a group lock survives a service write and a tree apply; a `default` mode does not create a service value |
| `apps/api/tier/runtime/src/modules/deployment/services/compile-service-settings.spec.ts` (planned) | every `consumer: 'plan'` binding reaches its declared target; a missing required key fails with the key name; a wrong-typed value fails instead of vanishing (the case `stringField` swallows today); `extra` never reaches the plan |
| `apps/dashboard/src/domains/service-settings/form.spec.ts` (planned) | a registry fixture with a cross-field rule: the dependent field hides, the error lands on the right row with the reason, and the emitted patch contains only edited paths |
| `apps/dashboard/src/domains/service-settings/patch.spec.ts` (planned) | draft diff → `{ set, unset }`; `null` is never sent; an unchanged field is not sent |

Browser (the repo's Playwright harness, `qa/run.mjs`, case format in `qa/cases.mjs`):

`qa/cases/settings.mjs` (planned), registered in `qa/cases.mjs`:

1. `goto /services/{{serviceId}}/settings`; choose the `compose` runner in
   `runtime.runner`; assert the compose-only rows appear and `build.dockerfilePath`
   disappears (predicate parity in a real browser);
2. set `runtime.health.timeoutSeconds` above `intervalSeconds`; assert the inline error
   names the interval and the save button is blocked;
3. fix it, save; `assertText` the provenance chip reads "this service"; reload and assert
   the value persists;
4. switch the instance to `staging` (`instance-scope.tsx`); set a different
   `runtime.replicas`; save; assert the production instance still shows the old value;
5. `apiGet /services/{{serviceId}}/settings` and assert the returned `values` and
   `provenance` match what the page shows (the harness's `apiGet` step exists for this).

---

## 20.11 Non-goals

- **Not a form/workflow engine.** No user-authored expressions, no scripting, no dynamic
  code. The predicate op set is closed; adding an op is a code change with tests on both
  sides.
- **Not a replacement for the execution registry.** `SERVICE_RUNNER_EXECUTIONS` /
  `SERVICE_PROVIDER_EXECUTIONS` (`executor-registry.ts`) stay the authority on whether an
  id can run. The settings registry references them and a test keeps the two honest.
- **Not per-environment schemas.** An environment changes values, never which fields
  exist. `scope` decides whether an overlay may set a key; it never adds one.
- **Not moving variables/secrets, domains, ports, bindings, roles or network policy into
  settings.** They are other aggregates (§20.6.2).
- **Not a config-as-code round-trip in this phase.** `manifest/plan` + `manifest/apply`
  keep their surface; when they write, they write through the settings PATCH.
- **Not a new UI kit.** The generic renderer uses `@deployer/ui/dashboard` and the
  existing controls; no new design system.
- **Not live collaboration.** One PATCH, optimistic etag, refetch on conflict.

## 20.12 Risks

| Risk | Mitigation |
|---|---|
| The registry becomes a programming language by accretion | closed op set, no user expressions, one evaluator, golden tests per op, a new op requires both server and browser tests |
| Derived zod errors are harder to explain than hand-written ones | errors are re-projected onto `SettingIssue` with the spec key and the failing `condition`; the raw zod error is never shown |
| Backfill maps a legacy key to the wrong meaning (the `dockerfilePath` collision, §20.1.1) | `migrate.ts` branches on the *runner/builder id*, not on the key name; `pending`/`refused` keys go to `extra` with a warning; equivalence tests before deletion |
| Dual-write drift during P1/P2 | the legacy projection is generated from settings by one function; a spec parses it with the old schemas; no route accepts divergent legacy input |
| Enforcement moves from browser to server and rejects saved trees | P1 only reports mismatches (`settings-enforcement-report`), P2 enforces; a fixture of the current trees must pass the report |
| Payload size of one read model (~200 specs + values) | specs are a separate cacheable read (`staleTime: Infinity`); values are sparse; provenance only for visible keys |
| A secret leaks through a validation message or a diff | `secret: true` returns `{ set, masked }`; every error path for a secret reports presence only; the config-history snapshot redacts (`config_revisions.snapshot`, `packages/schema/src/global/project/config-revision.ts`) |
| Dashboard older than the server loses fields | unknown keys are preserved in `extra` and rendered as read-only with reason `unknown`; an unknown control type degrades to a read-only row, not to deletion |
| The service settings page and the build/runtime tabs disagree during P2 | one read model, one patch path; the tabs consume `services.settings` instead of the retired browser overlay |

## 20.13 Follow-on work this document does not schedule

- the project's own settings surface when a project needs values that outlive its root
  group (`projects.settings` joining the chain at project position);
- the same registry applied to node/cluster settings (the DSL is general; the specs are
  not);
- promoting the compiled plan into the sealed manifest as its canonical config block
  (`apps/api/tier/runtime/src/modules/deployment/services/deployment/deployment.service.ts`,
  `compilePlan`/`createCompiledPlanSnapshot`);
- deleting `apps/dashboard/src/domains/tree/core/catalog.ts` `KEYS` once every consumer reads
  `SETTING_SPECS` (P4), keeping only the section labels.

## See also

- [05 — Service anatomy](./05-service-anatomy.md): the module shape this design adds files to.
- [16 — Web data](./16-web-data.md): the read path for the settings view.
- [17 — Console contracts](./17-console-contracts.md): `FormSheet`, `PageFrame`, capability gates.
- [Service model](./service-model.md): provider → builder → image → runner chain.
- [Group settings and access](./group-settings-and-access.md): the group schema and cascade this design generalises.
- [Effect + oRPC conventions](./effect-orpc-conventions.md): the `validation` error kind used in §20.8.2.

