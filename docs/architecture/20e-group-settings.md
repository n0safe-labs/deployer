# 20e — Group settings: one stored aggregate, one cascade, one enforcement point

**Status:** target design, implementation-ready. It amends
[20](./20-service-settings-model.md) §20.5 (the `group` layer becomes one layer per group and
gets a real project boundary) and [20c](./20c-restrictive-settings.md) (the narrowing mechanism
is adopted, but from the server). It replaces
`apps/dashboard/src/domains/tree/settings-previews/settings.ts` **and** `apps/dashboard/src/domains/tree/routing-policy/policy.ts`
as the authority: both remain as an optimistic preview until G4.

**Decision in one paragraph.** A group setting is a server-stored row addressed by
`(group, key, env_kind)` in `group_settings`, with its narrowing in `group_setting_allows`; the
project is the nearest ancestor group that carries `project_id`, not the company root. One pure
resolver in `@deployer/capabilities` reads `default → every group from the root down (the project
group labelled `project`) → service → environment`, applies `override | default | merge`, then
enforcement (`enforced` = an exact lock for scalar keys, a floor for merge keys), then narrowing
(the universe intersected with every `allow` from the root down). The project service exposes that resolver as a first-class oRPC surface —
read with provenance, `{ set, unset }` patch, enforcement, allow, explain, and a subtree impact
preview — and refuses every write that would loosen an enforced value or widen an allow. The
dashboard renders the server's provenance instead of recomputing it; the runtime seed reads the
same resolver, so a group change reaches a deployment through one algorithm rather than four.

---

## 1. What exists today, grounded

| Concern                          | Today                                                                                                                                                                                           | Where                                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Values, enforcement, value scope | `group_settings(group_id, key, value, enforced, env_kind)`, unique on `(group_id, key, coalesce(env_kind,'*'))`                                                                                 | `packages/schema/src/global/project/group.ts`                                                  |
| Narrowing                        | `group_setting_allows(group_id, key, env_kind, allow)`; `allow` is `{kind:'values',values}` or `{kind:'range',min?,max?}`                                                                       | same file                                                                                           |
| Declared environments            | `group_environments` (`name`, `kind` ∈ production/staging/development/custom, `order`, `enforced`)                                                                                              | same file                                                                                           |
| Creation defaults                | `group_blueprints` (stack, primitive, builder, runner kind, tier, owner)                                                                                                                        | same file                                                                                           |
| Wire                             | `groupContract`: `tree`, `sync`, `save` (whole-tree apply), `setSetting`, `resetSetting`, `create/update/remove`, environments, blueprint, `moveService`, `schema`                              | `packages/contracts/project/modules/group/index.ts`                                                 |
| Project-side write               | `setSetting` checks enforced ancestors by value only; `apply` deletes and reinserts every `group_settings`, `group_setting_allows`, `group_environments`, `group_blueprints` row of the tree    | `apps/api/tier/project/src/modules/group/repositories/group.repository.ts`                          |
| Value equality                   | `containsSettingValue` / `sameValue` (JSON, order-insensitive)                                                                                                                                  | `apps/api/tier/project/src/modules/group/setting-value/setting-value.ts`, re-exported by `@deployer/capabilities` |
| Server resolution for services   | Layers `default → project → group → service → environment`; **root group is labelled `project`**; groups are collapsed nearest-wins into one `group` layer; allows use "nearest narrowing wins" | `apps/api/tier/project/src/modules/service/services/service-settings/service-settings.service.ts` (`layersOf`)       |
| Pure resolver                    | `resolveSettings`, `explainSetting`, `SettingLayer`, `ResolutionIssue`                                                                                                                          | `packages/capabilities/src/resolve/resolve.ts`                                                              |
| Runtime seed                     | `getRuntimeConfigurationSeed` folds group rows itself: `isNull(envKind)` only, `enforced` wins as an overwrite, no allows, no project boundary                                                  | `apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts`                |
| Runtime projection               | `applySettingsToSavedService` maps registry keys onto the legacy service shape                                                                                                                  | `apps/api/tier/runtime/src/modules/deployment/services/settings-to-service-config/settings-to-service-config.ts`               |
| Dashboard authority              | `resolveSetting`, `validateWrite` (client); `allowedSet`, `constraintOf`, `violationsOf`, `blocksDeploy`, `ladderOf` (client narrowing)                                                         | `apps/dashboard/src/domains/tree/settings-previews/settings.ts`, `apps/dashboard/src/domains/tree/routing-policy/policy.ts`                                      |
| Dashboard writes                 | every change is one `groups.save(toApply(state))`; failures are swallowed by `.catch()` → invalidate                                                                                            | `apps/dashboard/src/domains/tree/core/store.ts`                                                          |
| Optimistic UI                    | `lock-impact.ts` counts groups/services a lock would change, in the browser                                                                                                                     | `apps/dashboard/src/domains/tree/components/settings/lock-impact/lock-impact.ts`                                                            |
| Audit                            | `config_revisions` with `resource_type ∈ {project, service, environment}`                                                                                                                       | `packages/schema/src/global/project/config-revision.ts`                                        |

Six defects make the aggregate not-first-class:

1. **Two resolvers disagree.** `service-settings.service.ts` labels the company root `project`
   and collapses all groups into one layer, so per-group provenance and per-group `enforced` are
   lost; `policy.ts` intersects allows while the server keeps only the nearest allow for a key.
2. **`resetSetting` has no enforcement check.** Deleting a setting row below an enforced ancestor
   succeeds (`group.repository.ts`, `resetSetting`), and the runtime simply stops seeing the lock.
3. **`setSetting` never checks the new value against `allow`.** A group may store a value its own
   or an ancestor's narrowing excludes; only the browser notices.
4. **`apply` is delete-then-reinsert.** It rewrites every settings row on every save, loses row
   version/audit identity, and accepts `settings[].groupId` values that are service ids — the FK
   is the only thing refusing them, which aborts the whole tree save.
5. **`env_kind` is silently dropped by the runtime.** The seed filters `isNull(envKind)`, so a
   production-scoped group value never reaches a deployment.
6. **No concurrency token.** `groups` and `group_settings` have no `version`; two tabs
   overwrite each other with a full-tree apply.

---

## 2. Wire model

### 2.1 Authoritative tables

| Table                        | Authoritative for                                                            | Not authoritative for                                                |
| ---------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `groups`                     | identity, parent, slug/path, `project_id` (the project boundary), `reserved` | anything settable                                                    |
| `group_settings`             | a value at a group, `enforced`, `env_kind`                                   | narrowing, environments, creation defaults                           |
| `group_setting_allows`       | a narrowing at a group for one key and `env_kind`                            | values                                                               |
| `group_environments`         | the environments a group declares (name, kind, order, enforced)              | the environment _instances_ of the deployment plane (`environments`) |
| `group_blueprints`           | what a new service in the group starts with                                  | cascade values                                                       |
| `group_service_environments` | which declared environments a service runs in                                | cascade values                                                       |

The placement rows are enforced by the deploy path, not only drawn by the tree: the runtime
resolves a service's declaration names from `group_service_environments` and refuses a project
environment whose name is not among them. A service with no rows keeps every environment of its
project (the pre-placement behaviour). The same panel on the service page and in its settings is
where the per-environment enable is edited; both write through the tree save, so the deploy gate
and the screen can never disagree.
| `service_settings` + `service_environments.overrides` | service and environment layers | project/group layers |

Two additive columns are added (G0):

- `groups.settings_version integer not null default 0` — one monotonic counter per group, the
  etag of its settings subtree. Bumped in the same transaction as any settings write.
- `group_settings.version integer not null default 0` and
  `group_setting_allows.version` — per-row write counter for audit and for the diff writer. Not
  exposed; the etag is the group counter so a read never has to aggregate `max(version)`.

`group_setting_allows.allow` keeps the two shapes the dashboard already writes. `20c` proposes
`match` and `keys`; they are **not** in this document's scope and the resolver rejects an unknown
kind with `allow_kind_unsupported` rather than ignoring it.

### 2.2 What one row means at each level

A row lives on a group; services never own a `group_settings` row (the FK forbids it — see the
defect in [20](./20-service-settings-model.md) §20.1.4).

| Level           | Identity                                                                                                                                                            | Meaning of a value row                                                       | Meaning of an allow row                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **project**     | the nearest ancestor group with `project_id != null`; when there is none, the root group (`parent_id = null`)                                                       | the project-wide value; the lowest override layer above the registry default | the project-wide ceiling for its subtree                   |
| **group**       | every other group on the lineage, root → leaf: the root and any group between it and the project group, then every group below the project group down to the target | this subtree's value; nearest wins, unless locked                            | this subtree's ceiling; intersected with every level above |
| **service**     | `services.group_id` is the leaf; values live in `service_settings`, never here                                                                                      | the service's own value                                                      | not applicable (a service has no subtree)                  |
| **environment** | `service_settings.env_kind` / `service_environments.overrides.settings`                                                                                             | a per-kind replacement for the service layer                                 | not applicable                                             |

Consequences worth stating because the code does not do this today:

- The layer order is **every group on the lineage root → target**, not only those below the
  project group. A value on the company root is still inherited by a project; it is a `group`
  layer, and the project group's value (one layer nearer) wins over it. The label `project` is
  provenance, not a filter — dropping the root because a project exists would lose every
  company-wide value.
- A **project group with `project_id`** is editable like any group; `reserved` (`_internal`) is
  read-only for settings too. The root group may not be deleted but may hold settings.
- `group_blueprints` is not a cascade layer. It is read at service creation only; a group
  settings read must not surface it as a value.

### 2.3 `env_kind` scoping

One rule per role, because values and restrictions must not be escapable the same way:

- **Values**: at one level and one key, a row with `env_kind = K` **replaces** the unscoped row
  for that level when resolving for `K`. No scoped row means the unscoped row applies. This
  matches `entriesAt` in `apps/dashboard/src/domains/tree/settings-previews/settings.ts`, and is why a level can
  say "replicas are 3 in production, otherwise inherit".
- **Allows**: a row with `env_kind = K` is **intersected** with every unscoped allow from the
  root down to the node. Scoping can therefore never widen a restriction. This matches
  `constraintOf` in `policy.ts` and `20c` §3.3; the service-side code that keeps only the nearest
  allow is corrected (§4.6).
- `env_kind` is only legal for keys whose registry spec has `scope: 'environment'`. A value row
  for a `scope: 'service'` key with a non-null `env_kind` is refused (`scope_env`). An `allow`
  may be scoped for any narrowable key, since a restriction that only exists in production is
  meaningful for service-scoped keys too.

### 2.4 `enforced`

`enforced` is a property of a value row, not a mode:

| Key mode               | An enforced row at level L means                                                   | A lower write may                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `override` / `default` | the exact value is fixed from L down                                               | nothing but the same value (`sameValue`); `unset` is refused                               |
| `merge`                | the value is a **floor**: lower levels may add, never remove an item the level set | add items (`containsSettingValue(enforced, candidate)`); a value that drops one is refused |

- An enforced row must carry a value. `enforced` without a value is refused (`enforce_no_value`).
- `enforceable: false` in the registry (or `appliesTo` not including `group`) refuses enforcement
  for that key (`not_enforceable`).
- The **nearest** enforcing row wins when two ancestors enforce, and the outer one is reported in
  `lockedBy` as `layers[].lockedBy` provenance. This is the only place specificity runs upward.

### 2.5 `allow`

`allow` narrows which values a level and everything below may hold. It never sets a value and
never locks one. The invariants:

1. The universe is the spec's control options (`static` list, provider options, owners, roles)
   after `optionRules`/`availabilityOf` — i.e. the same set the form shows.
2. The allowed set at a node is `universe ∩ allow(root) ∩ … ∩ allow(node)`, with unscoped and
   `env_kind` allows intersected (§2.3).
3. An allow at L must be a subset of the allowed set at `parent(L)`. Writing a wider set is
   refused (`allow_widen`); the message names the level that already excludes the value.
4. An allow set may not be empty (`allow_empty`), and may not exclude a value enforced at or
   above L (`allow_excludes_enforced`).
5. An allow may not be written for a key the registry marks `narrowable: false`
   (`not_narrowable`) or whose `binding.consumer` is `'none'` (`no_consumer`).
6. Writing an allow changes no other row. It only creates violations (§4.7).
7. To clear narrowing, delete the row; a `null` allow on the wire means "no narrowing here",
   not "inherit". Inheritance is the absence of a row.

### 2.6 Invariants

| #   | Invariant                                                                    | Enforced by                                                 |
| --- | ---------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 1   | A row addresses `(group_id, key, coalesce(env_kind,'*'))` and is unique      | existing unique index                                       |
| 2   | `key` is declared in `SETTING_SPECS`                                         | write gate                                                  |
| 3   | `key.appliesTo` includes `group` for a value or enforcement write            | write gate                                                  |
| 4   | `enforced ⇒ value present`                                                   | write gate + DB `CHECK (not enforced or value is not null)` |
| 5   | `allow ≠ widening`, `allow ≠ empty`, `allow` excludes nothing enforced above | write gate                                                  |
| 6   | A child value is permitted by the full allow chain at write time             | write gate                                                  |
| 7   | A lower write never removes what an enforced ancestor set                    | write gate                                                  |
| 8   | `reserved` groups accept no settings write                                   | write gate                                                  |
| 9   | A settings write bumps `groups.settings_version` for every touched group     | repository transaction                                      |
| 10  | A tree apply touches only changed rows                                       | diff writer (§5.2)                                          |

---

## 3. oRPC surface in the project tier

### 3.1 Files

| File                                                                                      | Role                                                                                           |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `packages/contracts/project/modules/group/settings.ts` (new)                              | zod shapes + five contracts; re-exported from `packages/contracts/project/modules/group/index.ts` |
| `apps/api/tier/project/src/modules/group/controllers/group-settings.controller.ts` (planned; wired in `group.controller.ts` today) | `@Implement` wiring; mirrors `group.controller.ts`                                             |
| `apps/api/tier/project/src/modules/group/services/group-settings/group-settings.service.ts` (new) | read, patch, enforcement, allow, explain                                                       |
| `apps/api/tier/project/src/modules/group/services/group-settings-write.ts` (new; planned)          | the single write gate: validation, cascade assertion, revision recording                       |
| `apps/api/tier/project/src/modules/group/services/group-settings-impact.ts` (new; planned)         | subtree enumeration + per-service before/after severity                                        |
| `apps/api/tier/project/src/modules/group/services/group-settings.snapshot.ts` (new; planned)       | redacted snapshot for `config_revisions`                                                       |
| `apps/api/tier/project/src/modules/group/repositories/group-settings.repository.ts` (new; planned) | row read by lineage, diff write, etag, subtree query                                           |
| `apps/api/tier/project/src/modules/group/domain/group-settings.errors.ts` (new; planned)           | typed refusals                                                                                 |
| `packages/capabilities/src/cascade.ts` (planned)                                              | `buildCascadeLayers`, `resolveCascade`, `allowedSetAt`, `explainCascade`, `postPassExclusions` |
| `packages/capabilities/src/cascade.spec.ts` (planned)                                         | the algorithm's table tests                                                                    |

`groupSettingsContract` is mounted in `groupContract` as `settings`:

```ts
export const groupContract = oc.router({
    // …existing entries
    settings: groupSettingsContract,
})
```

so a caller addresses `groups.settings.read`, `groups.settings.patch`, … without a second router.

### 3.2 zod shapes

```ts
// packages/contracts/project/modules/group/settings.ts
import { jsonSchema } from '@deployer/capabilities'

export const envKindSchema = z.enum([
    'production',
    'staging',
    'development',
    'custom',
])
export const groupSettingSourceSchema = z.enum([
    'default',
    'project',
    'group',
    'service',
    'environment',
])

/** What one level did for one key: the ladder row, and the input to `explain`. */
export const groupSettingLayerSchema = z.object({
    source: groupSettingSourceSchema,
    /** Null for the registry default. */
    levelId: z.uuid().nullable(),
    levelName: z.string(),
    action: z.enum([
        'default',
        'set',
        'merge',
        'skip-locked',
        'skip-scope',
        'skip-hidden',
        'skip-excluded',
    ]),
    value: jsonSchema.optional(),
    /** This level's own row for the key and scope, when it has one. */
    enforced: z.boolean(),
    allow: groupAllowSchema.nullable(),
    why: z.string(),
})

export const groupSettingAllowedSchema = z.object({
    /** Null when the universe is numeric (a range). */
    values: z.array(z.string()).nullable(),
    min: z.number().nullable(),
    max: z.number().nullable(),
    limited: z.boolean(),
    empty: z.boolean(),
    /** Root first; each entry is one level whose allow took part. */
    limitedBy: z.array(z.object({ levelId: z.uuid(), levelName: z.string() })),
    /** Universe values excluded, and the level that excludes each (root first). */
    excludedBy: z.record(z.string(), z.uuid()),
})

export const groupSettingValueSchema = z.object({
    key: z.string(),
    label: z.string(),
    mode: z.enum(['override', 'default', 'merge']),
    appliesTo: z.array(z.enum(['group', 'service'])),
    visible: z.boolean(),
    disabledReason: z.string().optional(),
    set: z.boolean(),
    value: jsonSchema.optional(), // omitted for a secret
    secret: z.boolean(),
    source: groupSettingSourceSchema.nullable(),
    levelId: z.uuid().nullable(),
    levelName: z.string().nullable(),
    locked: z.boolean(),
    lockedBy: z.object({ levelId: z.uuid(), levelName: z.string() }).optional(),
    status: z.enum([
        'ok',
        'defaulted-by-policy',
        'needs-choice',
        'blocked',
        'violation',
    ]),
    allowed: groupSettingAllowedSchema,
    /** Root → leaf; levels that did nothing are omitted. */
    layers: z.array(groupSettingLayerSchema),
})

export const groupSettingsReadSchema = z.object({
    groupId: z.uuid(),
    path: z.string(),
    environmentKind: envKindSchema.nullable(),
    values: z.array(groupSettingValueSchema),
    /** Rows whose key the registry no longer declares: preserved, never resolved. */
    unknown: z.array(z.object({ key: z.string(), value: jsonSchema })),
    /** Counts for the page header and the tree badge. */
    counts: z.object({
        groups: z.number().int().nonnegative(),
        services: z.number().int().nonnegative(),
        servicesInViolation: z.number().int().nonnegative(),
    }),
    issues: z.array(
        z.object({
            key: z.string(),
            code: z.enum([
                'unknown-key',
                'wrong-scope',
                'not-allowed',
                'out-of-range',
                'enforced',
                'merge-removes-enforced',
            ]),
            message: z.string(),
        })
    ),
    etag: z.string(),
})

export const groupSettingsWriteResultSchema = groupSettingsReadSchema.extend({
    /** Descendants that refused a `scope: 'subtree'` write, with the gate's own code. */
    skipped: z
        .array(
            z.object({
                groupId: z.uuid(),
                path: z.string(),
                code: z.string(),
                message: z.string(),
            })
        )
        .default([]),
    /** One per touched group: what `groups.settings.revisions` lists. */
    revisionIds: z.array(z.uuid()).default([]),
})

export const groupSettingsPatchSchema = z
    .object({
        environmentKind: envKindSchema.nullable().default(null),
        set: z.record(z.string(), jsonSchema).default({}),
        unset: z.array(z.string()).default([]),
        /** The `etag` the operator read; a mismatch is a conflict, not last-write-wins. */
        expectedEtag: z.string().optional(),
        dryRun: z.boolean().default(false),
        /** `group` writes this group only; `subtree` writes the same change on every descendant that accepts it. */
        scope: z.enum(['group', 'subtree']).default('group'),
    })
    .strict()

export const groupSettingsEnforcementSchema = z.object({
    key: z.string().min(1),
    environmentKind: envKindSchema.nullable().default(null),
    /** `false` clears the lock and keeps the value. */
    enforced: z.boolean(),
    expectedEtag: z.string().optional(),
})

export const groupSettingsAllowSchema = z.object({
    key: z.string().min(1),
    environmentKind: envKindSchema.nullable().default(null),
    /** `null` deletes the narrowing row. */
    allow: groupAllowSchema.nullable(),
    expectedEtag: z.string().optional(),
})

export const changeSeveritySchema = z.enum([
    'noop',
    'scale',
    'rollout',
    'recreate',
    'route',
    'release',
    'approval',
    'destructive',
])

export const groupSettingsImpactSchema = z.object({
    /** Per key: the change that was previewed. */
    changes: z.array(
        z.object({
            key: z.string(),
            before: jsonSchema.optional(),
            after: jsonSchema.optional(),
        })
    ),
    summary: z.object({
        groups: z.number().int().nonnegative(),
        services: z.number().int().nonnegative(),
        affected: z.number().int().nonnegative(),
        blocked: z.number().int().nonnegative(),
        bySeverity: z.record(
            changeSeveritySchema,
            z.number().int().nonnegative()
        ),
    }),
    items: z.array(
        z.object({
            serviceId: z.uuid(),
            serviceName: z.string(),
            servicePath: z.string(),
            key: z.string(),
            severity: changeSeveritySchema,
            before: jsonSchema.optional(),
            after: jsonSchema.optional(),
            explanation: z.string(),
            /** Present when the write would be refused for this service. */
            blocked: z
                .object({
                    code: z.enum([
                        'enforced',
                        'not-allowed',
                        'out-of-range',
                        'reserved',
                        'no-consumer',
                    ]),
                    message: z.string(),
                })
                .optional(),
        })
    ),
    truncated: z.boolean(),
})
```

`changeSeveritySchema` mirrors `ChangeSeverity` in `packages/capabilities/src/impact.ts`, so the
group preview and the service impact sheet use one vocabulary. It is declared here because the
capabilities package exports the type, not a zod enum; a test asserts the two lists are equal.

The legacy `groupSettingValueSchema` (`string | number | boolean | string[] | Record<string,string>`)
is replaced by `jsonSchema` in `groupSettingSchema` and `groupApplySchema`. The old union rejected
registry values that are arrays of objects or numeric maps, so a group could not store a rows
control at all. The read model keeps `groupSettingSchema` for `tree` compatibility in G1 and
drops it at G4.

### 3.3 Procedures

| Procedure                     | HTTP                                          | Body / query                              | Returns                                                                      |
| ----------------------------- | --------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------- |
| `groups.settings.read`        | `GET /groups/:groupId/settings`               | `?environmentKind=`                       | `groupSettingsReadSchema`                                                    |
| `groups.settings.patch`       | `PATCH /groups/:groupId/settings`             | `groupSettingsPatchSchema`                | `groupSettingsWriteResultSchema` (for `dryRun` too; `dryRun` writes nothing) |
| `groups.settings.enforcement` | `PATCH /groups/:groupId/settings/enforcement` | `groupSettingsEnforcementSchema`          | `groupSettingsWriteResultSchema`                                             |
| `groups.settings.allow`       | `PATCH /groups/:groupId/settings/allow`       | `groupSettingsAllowSchema`                | `groupSettingsWriteResultSchema`                                             |
| `groups.settings.explain`     | `GET /groups/:groupId/settings/explain`       | `?key=&environmentKind=`                  | `groupSettingValueSchema`                                                    |
| `groups.settings.impact`      | `POST /groups/:groupId/settings/impact`       | `groupSettingsPatchSchema` (preview only) | `groupSettingsImpactSchema`                                                  |
| `groups.settings.revisions`   | `GET /groups/:groupId/settings/revisions`     | `?limit=`                                 | existing `configRevisionViewSchema` list                                     |

`groups.settings.enforcement` and `groups.settings.allow` exist as separate procedures, not patch
keys, because they are the two writes whose refusals need a different explanation than "invalid
value", and because a screen can lock or narrow a key it does not set. `patch` remains the only
way to change values.

`groups.settings.patch` with `scope: 'subtree'` is the bulk apply: the same `set` is written on
every descendant group whose own allow chain permits it, and on the target. Descendants that
would be refused are skipped, and each appears once in the result's `skipped[]` with the gate's
own code and the descendant path; the call is all-or-nothing only for the target. This is
deliberate: an owner applying "CPU limit 2" to a subtree must not fail because one grandchild
narrows CPU to 1.

### 3.4 Error codes

Two typed failures are added in
`apps/api/tier/project/src/modules/group/domain/group-settings.errors.ts` (planned). Both are domain
errors, so they map onto the existing effect-oRPC kinds (`validation`, `conflict`) and need no
transport change.

```ts
export class GroupSettingsInvalid extends domainError(
    'GroupSettingsInvalid',
    'validation'
)<{
    readonly etag: string
    readonly issues: readonly {
        readonly path: string // the key, or the row path inside it
        readonly key: string
        readonly code:
            | 'unknown_key'
            | 'not_settable' // appliesTo excludes group, or role-only key
            | 'not_enforceable'
            | 'enforce_no_value'
            | 'not_narrowable'
            | 'no_consumer' // registry binding.consumer === 'none'
            | 'scope_env' // env_kind on a service-scoped key
            | 'enforced'
            | 'merge_removes_enforced'
            | 'not_allowed'
            | 'allow_widen'
            | 'allow_empty'
            | 'allow_excludes_enforced'
            | 'allow_kind_unsupported'
            | 'check_failed'
            | 'type'
            | 'reserved'
            | 'apply_legacy_settings' // groups.save still carried settings/allows
        readonly message: string
        readonly enforcedBy?: { levelId: string; levelName: string }
        readonly condition?: unknown // the registry Check that failed
        readonly hint?: string
    }[]
}>() {}

export class GroupSettingsConflict extends domainError(
    'GroupSettingsConflict',
    'conflict'
)<{
    readonly reason: string
    readonly etag: string // the current one, so the client can re-apply
}>() {}
```

| Situation                                                  | Class                   | Code                                  |
| ---------------------------------------------------------- | ----------------------- | ------------------------------------- |
| stale `expectedEtag`                                       | `GroupSettingsConflict` | `stale_etag`                          |
| concurrent enforcement change found inside the transaction | `GroupSettingsConflict` | `stale_etag`                          |
| unknown group / wrong owner                                | `ResourceNotFound`      | —                                     |
| reserved group write                                       | `GroupSettingsInvalid`  | `reserved`                            |
| value not declared                                         | `GroupSettingsInvalid`  | `unknown_key`                         |
| value outside the allow chain                              | `GroupSettingsInvalid`  | `not_allowed`                         |
| clearing or loosening an enforced ancestor                 | `GroupSettingsInvalid`  | `enforced` / `merge_removes_enforced` |
| widening / emptying an allow                               | `GroupSettingsInvalid`  | `allow_widen` / `allow_empty`         |
| allow excluding an enforced value                          | `GroupSettingsInvalid`  | `allow_excludes_enforced`             |
| registry check failed after the patch was applied          | `GroupSettingsInvalid`  | `check_failed`                        |
| subtree descendant that refuses the bulk write             | not an error            | the gate's code in `skipped[]`        |

`condition` and `conditionPath`-equivalent detail come from the registry `Check` that failed, so
the form can mark the exact field instead of re-deriving the rule.

### 3.5 Patch semantics

- `set` and `unset` name dotted keys; a key in both is refused (`check_failed`, message "a key cannot be set and unset").
- `null` inside `set` is refused; use `unset` so "clear" has one spelling.
- A patch is validated **after** being applied to the proposed rows and resolved, so a cross-key
  `Check` sees the resulting value, not the fragment.
- `dryRun: true` performs the whole computation (including subtree scope) and returns the read
  model/impact without writing and without bumping `settings_version`.
- Arrays are replaced wholesale; rows carry identity inside the array, matching
  [20](./20-service-settings-model.md) §20.8.1.
- `unset` removes the value (and the enforcement with it). Removing narrowing is
  `groups.settings.allow` with `allow: null`, so a value and a ceiling are cleared independently.

---

## 4. Resolution: the shared cascade

### 4.1 Layers

`buildCascadeLayers(input)` in `packages/capabilities/src/cascade.ts` (planned) is the only place rows become
layers. It takes rows already filtered to the lineage and returns low → high:

```ts
type CascadeInput = {
    readonly specs: readonly SettingSpec[]
    readonly lineage: readonly {
        readonly groupId: string
        readonly parentId: string | null
        readonly name: string
        readonly projectId: string | null
        readonly reserved: boolean
    }[]
    readonly rows: readonly { groupId: string; key: string; value: Json; enforced: boolean; envKind: string | null }[]
    readonly allows: readonly { groupId: string; key: string; allow: SettingAllow; envKind: string | null }[]
    readonly service?: { id: string; name: string; settings: readonly {...}[] }
    readonly environmentKind: string | null
    readonly facts: CapabilityFacts
}
```

Order:

1. `default` — `spec.default`, no `levelId`.
2. One **`group` layer per group on the lineage root → target**, in path order; the layer whose
   group is the project (nearest ancestor with `projectId != null`, else the root) is labelled
   `project` in provenance, the rest `group`. `levelId` = the group id. Do not collapse:
   collapsing is what loses `enforcedBy` and the ladder today.
3. `service` — `service_settings` rows with `env_kind is null`, only when resolving for a service.
4. `environment` — `service_settings` rows with `env_kind = K`, only when resolving for a service
   and a kind.

`SettingLayer` gains two optional fields so a step can name its level without a new enum value:

```ts
export type SettingLayer = {
    readonly id: SettingLayerId // unchanged union
    readonly levelId?: string
    readonly levelName?: string
    readonly values: Readonly<Record<string, MaybeValue>>
    readonly enforced?: readonly string[]
    readonly allows?: Readonly<Record<string, SettingAllow>>
}
```

`ResolutionStep` gains the same two. The wire schemas of the service read model are additive, so a
G0 client keeps parsing.

### 4.2 Algorithm

`resolveCascade(input)` is the specification; `resolveSettings` keeps its signature and becomes a
thin wrapper that calls the same core, so no caller that already imports it changes.

For each spec, in `spec.order`:

1. **Universe** `U(spec, facts)` — the control's options after `optionRules` and `availabilityOf`.
   Numeric and text controls have no universe; their `allowed` is a range or absent.
2. **Allow chain** `A` — start from `U`, then for each layer low → high, for every allow on this
   key at that layer: intersect (`values`) or tighten (`range`). A `values` allow and a `range`
   allow on one key is a registry error (`allow_kind_unsupported` at write time); the resolver
   reports it and keeps the narrower of the two.
3. **Candidate layers** — for each level, apply the `env_kind` value rule (§2.3): the scoped row
   for `K` if present, else the unscoped row.
4. **Enforcement** — the nearest layer with this key in `enforced`:
    - scalar key: that value wins; every higher layer is `skip-locked`; `locked = true`,
      `lockedBy = { levelId, levelName }`.
    - merge key: fold from the enforcing layer up, checking that each higher contribution
      `containsSettingValue(enforcedFloor, candidate)`; a contribution that removes an item is
      reported `merge-removes-enforced` and skipped.
5. **Modes** (no enforcement):
    - `override` — nearest layer wins.
    - `default` — nearest layer wins, but the value is a suggestion: a _service_ value or
      environment overlay replaces it without a conflict; the read model reports
      `source = level` and the form renders "starts from" rather than "set".
    - `merge` — fold root → leaf; arrays union by value (lower order preserved), maps shallow-merge.
6. **Post-pass against the final allow chain** — the effective value must be permitted by `A`.
   This is the step both current implementations miss.
    - If the winning layer is **not the node's own** (an inherited value), it is skipped and the
      nearest remaining permitted layer is tried; if none remains, go to 7.
    - If the winning layer **is the node's own** (a stored group value, a service value, an
      environment overlay), it is kept and the value's `status` is `violation`; the deploy path
      turns that into a block at G3.
7. **Fallbacks** — a permitted `spec.default`, else the sole member of `A` when
   `A.limited && |A.values| = 1` (`status: 'defaulted-by-policy'`, source `policy`), else
   `ABSENT` (`needs-choice` when `A.limited`, else `ok`). `A.empty` ⇒ `status: 'blocked'` and no
   value.
8. **Provenance** — the steps array is kept in wire shape: every level that contributed, was
   skipped, or narrowed, with `why` in words. `explainCascade(key)` returns the same steps.

`resolveCascade` returns `{ values, allowsAt, issues, violations }`:

- `issues`: unknown keys, wrong scope, `not-allowed`, `out-of-range`, `enforced`,
  `merge-removes-enforced` (existing `ResolutionIssue` codes plus `unknown-key`).
- `violations`: `{ levelId, key, value, policyLevelId, offending }` for every stored value the
  final allow chain excludes, whether or not it is the effective value. This is the server's
  version of `violationsOf` in `policy.ts`, and the input to `servicesInViolation`.

### 4.3 Modes, restated once

`mode` is a property of the key, never of a row. A group cannot make `runtime.replicas` behave as
a merge by writing a list; the registry decides. This is the rule `settingKeyModeSchema` already
states and `resolve.ts` already implements.

### 4.4 Unknown keys and no-consumer keys

- **Unknown** (stored, not declared): listed in `unknown`, never merged, never offered; a write is
  refused `unknown_key`. The row is preserved so an older dashboard cannot erase a newer key —
  the same guarantee [20](./20-service-settings-model.md) §20.4.3 makes for services.
- **Declared but no consumer** (`binding.consumer === 'none'`): visible read-only with the
  registry's reason; `set`, `enforcement` and `allow` are all refused `no_consumer`. A ceiling on
  a key nothing reads is a lie, and `service-config-parity` already refuses the value write.
- **Declared, not group-applicable** (`appliesTo` excludes group): a value write is refused
  `not_settable`; an `allow` is still accepted if the key is `narrowable`, because a ceiling for
  services below is valid even when the group itself cannot hold the value.
- **Role-only key** (`appliesTo: []`, e.g. `access.roles`): neither value nor allow.

### 4.5 Provenance shape

The read model's `groupSettingValueSchema` is the provenance. Two additions to the existing
`Provenance` type in [20](./20-service-settings-model.md) §20.5.3 are normative here:

- `levelId`/`levelName` are required for a group layer (the service read model today reports
  `source: 'group'` with no level).
- `allowed.limitedBy` and `allowed.excludedBy` are server-computed, so the "why can't I pick
  this?" tooltip does not re-implement `policy.ts`.

### 4.6 Fixes to the code this replaces

| Current code                                                                  | Correction                                                                                                                 |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `service-settings.service.ts` `layersOf`: `depth === 0` is labelled `project` | project layer = nearest ancestor with `projectId`, else root; the company root is no longer the project of a project group |
| `layersOf` collapses groups into one `group` map                              | one layer per group, with `levelId`; enforcement stays per level                                                           |
| `layersOf` keeps the nearest allow per key                                    | intersect every allow from the project down; scope-intersect (§2.3)                                                        |
| `resolve.ts` checks allows only on the `set` step                             | check the final value in a post-pass, and skip inherited values that the chain excludes (§4.2.6)                           |
| `resolve.ts` reports unknown keys only from `layer.values`                    | also report unknown allows (`allow_kind_unsupported` for a shape the resolver does not know)                               |
| `group.repository.setSetting` checks ancestors but not `allow`                | the write gate resolves the proposed cascade and refuses `not_allowed`                                                     |
| `group.repository.resetSetting` has no enforcement check                      | refuse `enforced`/`merge_removes_enforced` when any ancestor is enforced                                                   |
| runtime seed folds with `isNull(envKind)`                                     | resolve with the target `env_kind` (§6)                                                                                    |
| runtime seed treats `enforced` as last-write-wins                             | apply scalar locking and merge floor through `resolveCascade`                                                              |

---

## 5. Enforcement

### 5.1 What a lower write must refuse

The gate is one function, `assertGroupSettingsWrite(proposal, current)`, called by `patch`,
`enforcement`, `allow` and the tree apply. It runs in this order so the message names the most
specific rule first:

| Write                      | Refused when                                                                             | Code                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `set[key] = v`             | `key ∉ SETTING_SPECS`                                                                    | `unknown_key`                                           |
|                            | `spec.binding.consumer === 'none'`                                                       | `no_consumer`                                           |
|                            | `spec.appliesTo` excludes `group`                                                        | `not_settable`                                          |
|                            | `spec.scope === 'service'` and `envKind ≠ null`                                          | `scope_env`                                             |
|                            | group is `reserved`                                                                      | `reserved`                                              |
|                            | registry check fails on the resolved result                                              | `check_failed`                                          |
|                            | `enforced` ancestor is scalar and `!sameValue(ancestor.value, v)`                        | `enforced` + `enforcedBy`                               |
|                            | `enforced` ancestor is merge and `!containsSettingValue(ancestor.value, v)`              | `merge_removes_enforced` + `enforcedBy`                 |
|                            | `v ∉ A(node, key, envKind)`                                                              | `not_allowed` + the excluding level                     |
| `unset[key]`               | any ancestor enforces the key                                                            | `enforced` / `merge_removes_enforced`                   |
| `enforcement[key] = true`  | key not `enforceable`, not group-applicable, or no value present                         | `not_enforceable` / `not_settable` / `enforce_no_value` |
| `enforcement[key] = false` | the value was enforced by an ancestor (a lower level cannot unlock what it did not lock) | `enforced`                                              |
| `allow[key] = a`           | key not `narrowable`, `no_consumer`, or `a` is not a subset of `A(parent)`               | `not_narrowable` / `no_consumer` / `allow_widen`        |
|                            | `a` is empty                                                                             | `allow_empty`                                           |
|                            | `a` excludes a value enforced at or above this level                                     | `allow_excludes_enforced`                               |
| `allow[key] = null`        | no narrowing row exists                                                                  | no-op (idempotent)                                      |

`set` also accepts the case where the value equals the inherited value: it writes an explicit row
(the UI offers "inherit" instead, but a script may pin). That is not a widening of anything.

### 5.2 Tree apply without delete/reinsert

`groups.save` stays for structure (groups, services, environments, blueprints, ports, bindings,
policies) and loses `settings`/`allows` at G2. Until then, its settings half is rewritten as a
diff:

```
GroupSettingsApply(ownerId, input):
  1. validate every input.settings.groupId is a group in input.groups   // the FK bug
  2. proposed = keyOf(existing) ∪ keyOf(input) by (groupId, key, envKind)
  3. for each proposed row: if changed, assertGroupSettingsWrite(...)
  4. one transaction:
       insert rows absent from existing            (version = 1)
       update rows whose value/enforced differ     (version = version + 1)
       delete rows absent from input               (only if no ancestor enforces — step 3)
       bump groups.settings_version for every touched group
  5. record one config_revision per touched group
  6. return tree(ownerId)
```

`keyOf` uses `coalesce(env_kind, '*')`, the same expression as the unique index, so the diff is
exact. Nothing is deleted that the input did not omit; nothing is inserted twice; `version`,
`created_at` and row ids survive an unchanged save. This is what makes an etag meaningful across
a tree save.

### 5.3 Concurrency

- `groups.settings_version` is the etag source. `read` returns `etag = "g:" + settingsVersion`
  (plus the environment kind, so two lenses do not share a token).
- Every write accepts `expectedEtag`; a mismatch fails `GroupSettingsConflict` with the current
  etag. The dashboard refetches and re-applies, never merges silently.
- The write transaction does `UPDATE groups SET settings_version = settings_version + 1 WHERE id = $1
AND settings_version = $expected` for the target; zero rows updated ⇒ `stale_etag`. A bulk
  write bumps every touched group in the same transaction.
- `SELECT … FOR UPDATE` on the lineage groups before validating enforcement, so a concurrent
  lock added by an ancestor between validation and write is caught rather than raced.
- Row-level `version` is not the etag: a subtree write touches several rows, and aggregating
  `max(version)` costs a scan on every read.

### 5.4 Audit and revision

- Add `'group'` to `configRevisionResourceTypeEnum` in
  `packages/schema/src/global/project/config-revision.ts` (G0, additive enum value).
- `recordGroupSettingsRevision(tx, { groupId, actorId, before, after, operation, parentRevisionId })`
  in `group-settings.snapshot.ts` writes `source: 'dashboard'`, `resourceType: 'group'`,
  `snapshot: { values, allows }` **redacted** (a `secret: true` key stores
  `redacted:sha256:<hash>`, the same rule as `config_revisions.snapshot`), `snapshotHash`.
- One revision per touched group per write. A bulk apply writes one per descendant, with the
  same `parentRevisionId`, so `groups.settings.revisions` can show "one action, N groups".
- Rollback reuses the existing config-history path and writes a NEW revision with
  `operation: 'rollback', rollbackOf: <revisionId>` — append-only, never a rewrite.
- The row `version` makes "which revision touched this row" answerable by joining
  `updated_at = config_revisions.applied_at` without storing a foreign key on every row.

---

## 6. Propagation to deployments

### 6.1 The runtime seed

`getRuntimeConfigurationSeed(serviceId)` in
`apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts` currently
returns a folded `settings` map. It is split:

```ts
// repository
getCascadeSeed(serviceId): {
    projectId, projectSettings,
    lineage: { groupId, parentId, name, projectId, reserved }[],   // root → service group
    groupRows: { groupId, key, value, enforced, envKind }[],
    allows: { groupId, key, allow, envKind }[],
    serviceRows: { key, value, envKind }[],
    service: { …legacy columns… },
}

// deployment.service.ts, after resolveDeploymentEnvironment
const cascadeKind = cascadeKindOf(environment)          // §6.2
const settings = resolveCascade({ …seed, environmentKind: cascadeKind, facts }).values
const storedService = applySettingsToSavedService(seed.service, { set: settings, unset: [] })
```

`deployment.service.ts` already resolves the environment at
`resolveDeploymentEnvironment` before `resolveDeploymentRequest`; the seed is fetched at line
~1359, so the resolution moves after the environment is known. That is the whole propagation
fix: a group change now reaches the plan through the same resolver the settings page shows.

`applySettingsToSavedService` remains the projection. It gains a `consumed: string[]` return so
the seed can report, once per deployment, keys the legacy shape does not map
(`settings-to-service-config.ts`). A group may not store such a key anyway (`no_consumer`), so
the warning is a guard against a registry drift, not a user-facing path.

### 6.2 Environment kind

`group_settings.env_kind` uses `production | staging | development | custom`;
`environments.kind` (deployment plane) uses `stable | preview | ephemeral`. There is no column
linking the two today, which is why the runtime drops scoped rows.

Add `environments.cascade_kind varchar(32) nullable` (G0). Backfill:

1. match `environments.slug` or `environments.name` against the declared
   `group_environments.name` of the project's lineage, case-insensitively;
2. `kind = 'stable'` and no match ⇒ `production`;
3. `kind ∈ {preview, ephemeral}` and no match ⇒ `custom`.

`cascadeKindOf(environment)` returns `cascade_kind`; the settings page's environment lens and the
deployment seed therefore resolve the same `K`. A null value resolves as unscoped, preserving
today's behaviour for a row the backfill could not classify.

### 6.3 Impact preview

`group-settings-impact.ts` answers "what will this affect" without writing:

1. Enumerate the subtree with one recursive CTE
   (`groups.parent_id`), plus the services whose `group_id` is in it.
2. Build the proposed rows in memory: current rows plus the patch, with the `scope` rule
   (`group` or `subtree`).
3. For every service in the subtree: `resolveCascade` before and after, project both through the
   same `artifactsOf` the service impact uses
   (`apps/api/tier/project/src/modules/service/services/service-settings/service-settings.service.ts`), and
   `diffWorkloads`.
4. Classify each changed artifact with `ChangeSeverity`; a service whose proposed row is refused
   by the write gate is `blocked` with the gate's code, not a severity.
5. Return `{ summary, items, truncated }`, capped at 500 services (the panel says "showing 500 of
   N"; the summary counts all).

`summary.affected` counts services with at least one non-`noop` item or a block;
`summary.blocked` counts refused ones. The same function backs `dryRun` on `patch`, so the
preview and the save cannot disagree.

---

## 7. Dashboard

### 7.1 Module layout

```
apps/dashboard/src/app/(app)/groups/[...path]/settings/page.tsx      the page
apps/dashboard/src/domains/group-settings/
  use-group-settings.ts     query + patch/enforcement/allow/impact mutations (etag, optimistic)
  patch.ts                  draft → { set, unset }; sends only edited paths
  provenance.ts             wire layers → existing Rung-like rows
  ladder.tsx                the inheritance ladder (wraps the existing ladder-popover)
  narrow-editor.tsx         the allow editor, options already narrowed by the server
  impact-panel.tsx          "what will this affect": counts, per-service severity, blocked
  bulk-apply.tsx            scope: subtree, with the diff preview
  sections.ts               page grouping, reusing the server's settings schema
```

The existing kit is reused unchanged: `FormSheet`, `Field`, `ConfirmDialog`, `InlineAlert` from
`@deployer/ui/dashboard`; `value-control.tsx`, `value-editor.tsx`, `setting-line.tsx`,
`state-marker.tsx` from `domains/tree/components/settings/`. The new part is where their data
comes from.

The route is a page, not the sheet `apps/dashboard/src/domains/tree/components/groups-projects/group-view.tsx` opens today. `openSettings` on the group header
links to `/groups/<path>/settings`; the sheet stays for the one-off "this setting" popover from a
tree row, now reading the same `groups.settings.read` with a preselected key.

### 7.2 The page

- **Header**: path, `counts.groups`, `counts.services`, `servicesInViolation` badge, the current
  etag's freshness, and the environment lens (`everywhere | production | staging | …`, from
  `group_environments` declared on the lineage). The lens is chosen once per page, as
  `instance-scope.tsx` already does for a service.
- **Sections**: the registry's pages (`SETTINGS_PAGES` / `settingsSchemaSchema.pages`), filtered by
  `appliesTo` and `availabilityOf`. A group-only section (`network.boundary`, `network.stance`, …)
  appears; a service-only key appears as a policy row ("applies to services below") only when it
  is narrowable.
- **Row**: effective value, provenance chip (`source`, `levelName`), lock icon + "locked by X",
  funnel icon + count when `allowed.limited`, and the "Why this value?" popover backed by
  `layers`. `own` is `levelId === groupId`; own values get the "set here" affordance and
  "Inherit" instead of a duplicate value.
- **Violations**: a row whose `status` is `violation` is shown with the offending value and the
  policy level; a group-level banner lists them. The fix action changes the value here (or links
  to the holder when the holder is above).

### 7.3 Inheritance ladder

`ladder.tsx` renders the server's `layers` root → leaf: one rung per level with a row, a skip, or
a narrowing. `provenance.ts` maps `groupSettingLayerSchema` onto the props
`ladder-popover.tsx` already accepts (`Rung` in `policy.ts`), so the component does not fork.
Depth comes from the server order; the browser no longer calls `levelsOf` or `ladderOf`.

`lock-impact.ts` is reduced to `describeImpact` (wording) and reads counts from
`groups.settings.impact`; the browser no longer walks the subtree for a lock confirmation.

### 7.4 Bulk apply to descendants

`bulk-apply.tsx`:

1. The person picks the keys and values (same controls as the page).
2. "Preview" calls `groups.settings.impact` with `scope: 'subtree'`.
3. The preview lists the descendants that would change (path, key, before → after, severity) and
   the ones that refuse (`skipped` with the reason and the group path).
4. "Apply" calls `groups.settings.patch` with the same body; the server re-validates, so a
   concurrent narrowing between preview and apply is refused rather than applied blindly.
5. The result is one revision per changed group, sharing `parentRevisionId`; the toast offers
   "Undo" as the inverse patch (not a whole-tree snapshot).

### 7.5 "What will this affect" panel

The panel is shared by the page (a single-key edit), the lock confirmation, and bulk apply. It
shows:

- a summary line ("6 services: 2 restart, 1 scale, 3 unchanged; 1 blocked");
- the per-service table, grouped by severity, each row linking to the service's settings page;
- a "blocked" section with the code and the fix ("payments narrows CPU to 1; change it there");
- a note when `truncated`.

This replaces `lockImpact` and the client-only peer count, and it is the same object returned by
`dryRun`, so the panel never promises something the save refuses.

### 7.6 Optimistic writes and undo

- `use-group-settings.ts` sends one mutation per user action. Optimistic update applies the patch
  to the cached read model; on `GroupSettingsConflict` it refetches and shows the conflict.
- Undo is the inverse patch (`{ set: previousOwn, unset: keysAdded }`), recorded by `history.ts`.
  It is not a `groups.save` of the whole tree, which is why two tabs can now edit different groups
  without clobbering each other.
- The tree store (`domains/tree/core/store.ts`) keeps `groups.save` for structure only. A settings
  write no longer calls `save`, so a settings failure can no longer be swallowed by the
  `.catch()` that currently hides it.

---

## 8. Migration

### 8.1 Phases

| Phase                              | Change                                                                                                                                                                                                                                                                                                       | Exit criterion                                                                                                                                     | Rollback                                                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **G0 — storage + pure resolver**   | add `groups.settings_version`, `version` on `group_settings`/`group_setting_allows`, DB checks from §2.6, `environments.cascade_kind` + backfill, `'group'` in the revision enum; add `packages/capabilities/src/cascade.ts` (planned) and its spec; `SettingLayer.levelId`; `appliesTo`/`narrowable` in `SettingSpec` | `cascade.spec.ts` reproduces every fixture of `resolve.spec.ts`, `policy.spec.ts` and the service-settings specs; no reader changed                | additive columns/enum; drop them                                                                                  |
| **G1 — dual-read, shadow**         | service settings and a new `groups.settings.read` use `resolveCascade`; the dashboard still resolves locally; a shadow comparator logs mismatches (`group-settings-shadow.ts`)                                                                                                                               | a fixture of current stored trees has zero mismatches on values, locks and allowed sets; mismatches are reported, never refused                    | delete the route; readers fall back                                                                               |
| **G2 — switch settings writes**    | `groups.settings.*` becomes the only settings writer; `groups.save` stops accepting `settings`/`allows` (rejects a non-empty list with `apply_legacy_settings`) and diffs whatever it still accepts; `setSetting`/`resetSetting` become aliases for one release window, then 410                             | `group-settings-write.spec.ts`, `group-settings.repository.spec.ts`; no service id reaches `group_settings`; a tree save changes only changed rows | re-enable the old `apply` path behind `groupSettingsWrite=legacy`; data is unchanged by the switch                |
| **G3 — enforcement authoritative** | the server refuses what the browser refuses; violations and impact come from the server; the runtime seed uses `resolveCascade` with `cascade_kind`                                                                                                                                                          | `group-settings-enforcement.spec.ts`, `group-settings.runtime-seed.spec.ts`; a group change reaches a deployment plan in an integration test       | `enforcement=report` makes G3 refuse nothing; the old seed path still exists as `legacySeed=true` for one release |
| **G4 — delete**                    | remove `tree/settings-previews/settings.ts`'s resolver, `tree/routing-policy/policy.ts`, `lock-impact.ts`'s subtree walk, `settings-schema.data.ts`, `groups.setSetting`/`resetSetting`, `groupSettingSchema` in the tree view; the ladder reads the server only                                                                              | grep for `resolveSetting(`/`allowedSet(`/`violationsOf(` under `apps/dashboard/src/domains/tree` is empty except tests; `bun check` green          | the code is deleted only after G3 has shipped for a release; a revert is a git revert, data untouched             |

Compatibility rules:

- G0/G1 are additive: an old dashboard keeps reading `groups.tree` and writing `groups.save`;
  the new columns default to 0 and the enum value is unused by old code.
- G2's diff apply accepts the exact payload the old dashboard sends, so rollback is safe. A row
  id sent by an old client is honoured on insert; on update the id is ignored in favour of the
  existing row.
- A legacy `settings[]` entry whose `groupId` is a service id is refused at G2 with
  `not_settable` and the group path, instead of aborting the transaction at the FK. That is the
  fix for [20](./20-service-settings-model.md) §20.1.4's silent data loss.
- Unknown keys read from an older row are preserved and listed; G4 does not delete them.

### 8.2 Legacy browser policy → stored narrowing

Two migrations, both idempotent:

1. **`providers.allow.*` → `allow`.** For each of
   `providers.allow.{dns,registry,git,secrets,notification}` at group G with value `[...]`, write
   `group_setting_allows` rows for the consumer key, as `20c` §4.3 specifies
   (`domains.dnsProvider`, `providers.registry`, `providers.gitHost`,
   `providers.secretManager`, `operations.alertChannel`) with `env_kind` copied and
   `allow: { kind: 'values', values }`. The legacy setting row is removed only after the allow row
   exists (`ON CONFLICT DO NOTHING`), so a re-run is a no-op. The five `providers.allow.*` specs
   are deleted from `settings-schema.data.ts` at G4.
2. **Allow-only entries.** The dashboard already stores a narrowing without a value as an entry
   whose value is `null` and which `toApply` writes only to `allows`
   (`domains/tree/core/store.ts`, `isAllowOnly`). The server read model keeps that meaning: an allow
   row with no value row is not a value, and `hasValue` is false. No data move is needed; the
   server must simply stop requiring a value beside an allow.

There is no server-side migration of the browser store: everything the dashboard writes today
already goes through `groups.save`, so "the browser tree policy" is a resolver running over
server rows, not a second store. G1–G4 move the resolver and the enforcement, not the data.

### 8.3 Rollback of a bad narrowing

A narrowing that lands and creates violations does not auto-fix anything. The owner sees
`servicesInViolation`, the impact panel, and can (a) delete the allow row, (b) change the
offending values, or (c) revert the revision from `groups.settings.revisions`. This is the
`grandfather` posture of `20c` §5, adopted as the only posture in G2; `onViolation` audit/block
levels are out of scope here.

---

## 9. Tests

Unit (Vitest, colocated):

| File                                                                                      | Asserts                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/capabilities/src/cascade.spec.ts` (planned)                                      | layer order with a project group nested under the root; one layer per group; `env_kind` replaces a value and intersects an allow; `override`/`default`/`merge`; scalar lock, merge floor; post-pass skip of an inherited excluded value; a node's own excluded value stays as `violation`; unknown key reported; `A.empty` ⇒ `blocked`; no-consumer key never resolves |
| `packages/capabilities/src/cascade.spec.ts` (planned; table)                               | the same fixtures as `apps/dashboard/src/domains/tree/routing-policy/policy.spec.ts` and `apps/dashboard/src/domains/tree/settings-previews/settings.spec.ts`, so the deleted browser resolver cannot have meant something else                                                                                                                                                                                                     |
| `apps/api/tier/project/src/modules/group/services/group-settings/group-settings.service.spec.ts` | read model: `source`/`levelId` for project vs group vs own, `lockedBy`, `allowed.excludedBy`; `explain` returns the same steps as `read`                                                                                                                                                                                                                               |
| `.../group-settings-write.spec.ts` (planned)                                               | every row of §5.1: unknown key, no consumer, `not_settable`, `scope_env`, reserved, `enforced` set/unset, merge floor, `not_allowed`, `enforce_no_value`, `not_enforceable`, widening allow, empty allow, allow excluding an enforced value, idempotent allow clear                                                                                                    |
| `.../group-settings.repository.spec.ts` (planned)                                          | diff apply inserts/updates/deletes exactly the changed rows, keeps ids and `created_at`, bumps `settings_version` once per touched group, rejects a service id in `settings[]`, rolls back entirely on a refused row                                                                                                                                                   |
| `.../group-settings-impact.spec.ts` (planned)                                              | subtree counts include nested groups; per-service severity from `diffWorkloads`; a service refused by the gate is `blocked`, not `noop`; `truncated` at the cap; `summary.affected` matches `items`                                                                                                                                                                    |
| `apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.spec.ts` | `getCascadeSeed` returns the lineage root → service group; `resolveCascade` at `cascade_kind = production` applies a production-scoped group value the old `isNull` fold dropped; enforced merge floor survives a service row                                                                                                                                          |
| `apps/api/tier/project/src/modules/group/group-settings.contract.spec.ts` (planned)        | zod: defaults (`environmentKind: null`, `scope: 'group'`, `dryRun: false`), `strict()` rejects an extra key, `jsonSchema` accepts every registry value fixture, `set`/`unset` overlap refused, error payloads carry `etag` and `issues`                                                                                                                                |

Browser (Playwright harness, `qa/cases.mjs` DSL: `goto`, `click`, `fill`, `choose`, `assertText`,
`assertPath`, `waitForText`, `capturePath`, `apiGet`). New `qa/cases/group-settings.mjs` (planned),
registered in `qa/cases.mjs`, one scenario per phase:

1. **G1** — open `/groups/{{projectGroupPath}}/settings`; assert the ladder for
   `releases.rollout` shows the same winner as before; `apiGet /groups/{{groupId}}/settings` and
   assert its `values[].source` and `layers` agree with the page.
2. **G2** — change `runner.restart` on the group; assert it persists after reload and that
   `apiGet /groups/tree` no longer carries the row under `settings` (it is written by the settings
   route); save an unrelated tree change and assert the settings row's `version` did not change.
3. **G3** — set `runtime.replicas` on a group, lock it, open a descendant group, and assert the
   row is disabled with "locked by"; attempt `PATCH` through `apiGet`-style direct call and assert
   the `enforced` issue; narrow CPU to a range and assert a descendant's out-of-range value is
   reported in the "what will this affect" panel.
4. **G4** — bulk apply "restart always" to a subtree and assert the diff preview counts the
   descendants, the applied rows carry one revision each, and Undo restores the previous values
   without touching the tree.

---

## 10. Non-goals

- **Not `onViolation` levels.** Every exclusion is grandfather-and-flag; `audit` and `block` stay
  a follow-up (`20c` §5).
- **Not arbitrary expressions.** The allow shapes stay `values` and `range`; `match`/`keys` wait
  for a consumer.
- **Not group access control.** Grants are `group-access.md`; this document only records that a
  group settings write is an owner-scoped write (`accessSelf` in `group.controller.ts`) and that a
  future grant join belongs at the same gate.
- **Not a new UI kit.** The page composes the existing controls and `FormSheet`.
- **Not a replacement for `service_settings`.** A service value stays in `service_settings`; a
  group row is never written with a service id.
- **Not live collaboration.** One patch, one etag, refetch on conflict.

## See also

- [20 — Service settings](./20-service-settings-model.md): the registry, the value model, the
  compile step this document reuses.
- [20c — Restrictive settings](./20c-restrictive-settings.md): the narrowing vocabulary and the
  selectors that write it.
- [21b — Impact algorithm](./21b-impact-algorithm.md): the severity diff used by the preview.
- [group-settings-and-access](./group-settings-and-access.md): the original cascade decisions.
- [Effect + oRPC conventions](./effect-orpc-conventions.md): the `validation`/`conflict` kinds the
  two new errors map onto.
