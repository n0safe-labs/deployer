# B10 — feature flags: integration notes

Branch `rewrite-v3`. This file lists every change that could **not** be made inside the
B10-owned paths because the file is shared with the other workstreams, plus the wiring
that connects the feature. Nothing here was applied to the shared files: the snippets
below are the exact edits the integrator must make.

- Migration slot owned by B10: **`20261210180000_0146_feature_flags` ONLY**. It sorts
  after B09's `0145`, and the ordering is checked by
  `packages/nest/schema/src/__tests__/global-migrations.spec.ts`.
- No B10 edit was made to `packages/nest/schema/src/global/platform/index.ts`,
  `packages/nest/schema/src/global/index.ts`,
  `packages/nest/schema/src/ownership/table-ownership.ts`,
  `packages/contracts/bff/index.ts`, `apps/api/tier/bff/src/bff.module.ts`,
  `apps/dashboard/src/lib/nav.ts`,
  `apps/dashboard/src/app/(app)/settings/settings-areas.ts`, root
  `package.json` / `bun.lock` / `turbo.json`, `infra/**`, or the dashboard shell.
- No dependency was added.

---

## 1. New tables and ownership

| Table                 | Owner | Migration | Written by                                      |
| --------------------- | ----- | --------- | ----------------------------------------------- |
| `feature_flags`       | `bff` | `0146`    | BFF feature-flag service (create/update/delete) |
| `feature_flag_events` | `bff` | `0146`    | every feature-flag write (append-only audit)    |

### 1.1 `packages/nest/schema/src/ownership/table-ownership.ts`

Add to the **bff** section, directly after `access_review_event: 'bff',`:

```ts
    // B10: persisted feature flags and their append-only audit trail. The BFF is
    // the editor: the rows are platform configuration, not a project/runtime fact.
    feature_flags: 'bff',
    feature_flag_events: 'bff',
```

Apply the ownership claim in the same change as the schema barrel line below. The
ownership spec reads `src/global/index.ts`; until both land, the tables are imported
by subpath and are intentionally not claimed.

### 1.2 Schema barrel

`packages/nest/schema/src/global/platform/index.ts` — add `./feature-flag` (a natural
anchor is after `./events`, before `./github-provider`):

```ts
export * from './feature-flag'
```

`packages/nest/schema/src/index.ts` needs no edit: it re-exports the global barrel.

### 1.3 A deliberate schema deviation: `feature_flag_events.flag_id` has no FK

The brief asked for `flag_id → feature_flags(id) ON DELETE CASCADE`. That contradicts
the delete audit: cascading erases the `deleted` event (and every earlier event) in the
same transaction, exactly when the history matters most; `ON DELETE SET NULL` would
lose the lookup key instead. The shipped schema and migration keep `flag_id` as the
historical id (non-null, indexed with `created_at DESC`) with **no foreign key**, and
the delete event lives in the same transaction as the row delete. `events(flagId)`
therefore still answers after a flag is deleted. If the cascade is non-negotiable, the
delete procedure must stop recording an event — do not silently do both.

---

## 2. Contract barrel and build entry

### 2.1 `packages/contracts/bff/index.ts`

Add the import near `fleetContract`:

```ts
import { flagsContract } from './modules/flags'
```

Add to the contract type annotation:

```ts
flags: typeof flagsContract
```

Add to the `oc.router({ … })` object:

```ts
    flags: flagsContract,
```

Add to the `export *` block:

```ts
export * from './modules/flags'
```

### 2.2 Build entry (declaration emit)

`packages/contracts/bff/pkg-build.config.ts`:

```ts
        'modules/flags.ts',
```

The wildcard subpath (`@deployer/bff-contracts/modules/flags`) resolves the source file
for today's type-checks, but `pkg-build --types` only emits declarations for configured
entries. Without this line, consumers of the published package do not get
`dist/types/modules/flags.d.ts`.

### 2.3 Why the dashboard has a local client

`apps/dashboard/src/domains/flags/client.ts` builds `flagsOrpc` with `OpenAPILink` +
`createTanstackQueryUtils` against `flagsContract` by subpath. This is required because
`packages/contracts/bff/index.ts` is not edited in this bundle: the app-wide
`@/lib/orpc` client does not know the `flags` namespace yet. After §2.1 is applied the
screen can switch to `orpc.flags` and delete the local client, but it must not do so
before the barrel lands or the dashboard type-check fails.

---

## 3. BFF module registration

`apps/api/tier/bff/src/bff.module.ts`:

```ts
import { FlagsModule } from './modules/flags/flags.module'
```

Place it alphabetically beside `FleetModule` in the `imports` array:

```ts
        FlagsModule,
        FleetModule,
```

The module owns its controller, repository and service. It declares `DatabasePort` as
its extra effect context; no other module imports or exports it.

---

## 4. Dashboard navigation

### 4.1 `apps/dashboard/src/lib/nav.ts`

Add `Flag` to the `lucide-react` import list (alphabetically after `FileClock`, before
`FolderTree`), then add this entry to `DEEP_LINKS` after the log-drains entry:

```ts
    {
        group: 'Settings',
        href: '/settings/flags',
        label: 'Feature flags',
        icon: Flag,
        keywords: ['flags', 'rollout', 'kill switch', 'experiment', 'toggle'],
    },
```

### 4.2 `apps/dashboard/src/app/(app)/settings/settings-areas.ts`

Add `Flag` to the `lucide-react` imports, then add this area to the `platform` group
(after log-drains is a natural anchor):

```ts
    {
        href: '/settings/flags',
        title: 'Feature flags',
        description:
            'Persisted typed flags with platform, project, environment and service scopes, rollout and an audit trail.',
        icon: Flag,
        group: 'platform',
    },
```

No layout/shell change: the page lives under the existing `/settings` frame.

---

## 5. What shipped (feature 1)

- `feature_flags`: stable key, name/description, `kind`
  (`boolean|string|number|json`), JSON value, enabled kill switch, scope
  (`platform|project|environment|service`) and derived `scope_ref`, one target id per
  scope, priority, rollout percentage, optimistic `row_version`.
- `feature_flag_events`: append-only audit with action
  (`created|updated|deleted|enabled|disabled|value_changed|rollout_changed|scope_changed`),
  actor, before/after snapshots and note.
- `evaluateFeatureFlag(candidates, context, fallback, requestedKey?)` in
  `@deployer/nest-schema/global/platform/feature-flag`: pure, deterministic; service >
  environment > project > platform, then priority desc, updatedAt desc, id asc. A
  disabled winning row is a kill switch and does not fall through. Unknown key/scope,
  kind mismatch, a partial rollout without a subject and an out-of-bucket subject all
  return the caller's fallback with the matching reason. The only additive deviation
  from the brief is the optional fourth `requestedKey`, so an empty candidate set can
  still name the key it did not find.
- BFF `flags` contract/module: list/get/create/update/delete/evaluate/events, all
  platform-admin-only. `delete` carries `rowVersion` in the query string (DELETE
  bodies are stripped by some proxies).
- Dashboard `/settings/flags`: DataTable, kind-specific value editor, scope picker from
  `useTree()` (no new backend call), rollout/priority/description, rowVersion conflict
  surfaced as “changed elsewhere”, delete confirm, audit panel and an evaluate preview
  with an explicit fallback. UI strings stay English (worker C translates later).

---

## 6. Degraded / honest paths

1. **Unknown key or no matching scope** → the explicit fallback, `source: 'fallback'`,
   `reason: 'unknown'`; `flagId`/`scopeKind` are null.
2. **Disabled winning row** → the fallback, `reason: 'disabled'`, with the row's
   `flagId`/`scopeKind`; a lower scope never resumes serving.
3. **Stored kind ≠ fallback kind** → the fallback, `reason: 'kind_mismatch'`; no
   coercion. A `json` flag only accepts an object or array.
4. **Partial rollout without a subject** → the fallback, `reason: 'rollout_excluded'`;
   no shared bucket. A full rollout (100) serves without a subject.
5. **Rollout bucket miss** → the fallback, `reason: 'rollout_excluded'`.
6. **Deleting a project/environment/service** cascades the flags scoped to it (the FKs
   in `feature_flags`), leaving their events readable by historical flag id.
7. **Editing/deleting with a stale rowVersion** → `FeatureFlagStaleError` (409) whose
   public message says the flag changed elsewhere; the row is unchanged.
8. **Duplicate key at one scope** → `FeatureFlagKeyTakenError` (409). The same key is
   still allowed at a different scope (that is how an override is written).
9. **Events after delete** → the audit endpoint keeps answering; no 404 hides the
   difference between “no history” and “flag is gone”.
10. **No runtime call site is wired in this bundle.** The pure evaluator is the SDK
    helper; a runtime consumer imports it and reads its candidates through its own
    tenant-scoped query. The BFF `evaluate` procedure is an admin preview, not a
    runtime service endpoint.
11. **The screen is admin-only.** A non-admin sees the denial state, not an empty list,
    and is not offered create/edit/delete/evaluate controls.
12. **Contract/nav/module visibility is a handoff.** Until §§1–4 are applied, the BFF
    does not serve `/flags`, the dashboard route is not linked, and the OpenAPI
    document does not list the namespace. The dashboard page and the local client are
    ready for the wiring.

---

## 7. Validation

Run by worker A with `/tmp/buncanary/bin/bun` (targeted only; repo-wide `bun fmt` /
`turbo` were not run):

| Command                                                                                                                                               | Result                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `cd packages/nest/schema && /tmp/buncanary/bin/bun check --no-script`                                                                                 | ✓ no type errors in 131 files                                                                                                 |
| `cd packages/nest/schema && /tmp/buncanary/bin/bun --bun vitest run src/global/platform/feature-flag.spec.ts src/__tests__/global-migrations.spec.ts` | ✓ 2 files / 17 tests                                                                                                          |
| `cd packages/contracts/bff && /tmp/buncanary/bin/bun --bun pkg-build --types`                                                                         | ✓ ok, 6 configured entries (see §2.2 for the `flags` entry)                                                                   |
| `cd packages/contracts/bff && /tmp/buncanary/bin/bun check --no-script`                                                                               | ✓ no type errors in 73 files                                                                                                  |
| `cd apps/api/tier/bff && /tmp/buncanary/bin/bun check --no-script`                                                                                    | ✓ no type errors in 824 files                                                                                                 |
| `cd apps/api/tier/bff && /tmp/buncanary/bin/bun --bun vitest run src/modules/flags`                                                                   | ✓ 1 file / 10 tests                                                                                                           |
| `cd apps/dashboard && /tmp/buncanary/bin/bun check --no-script`                                                                                       | ✓ no type errors in 1,303 files                                                                                               |
| `cd apps/dashboard && /tmp/buncanary/bin/bun --bun vitest run src/domains/flags`                                                                      | ✓ 1 file / 13 tests                                                                                                           |
| `/tmp/buncanary/bin/bun scripts/check-contract-implementations.ts`                                                                                    | ✓ OK: 1405 procedures across 7 contract packages; the only deferred item is setupContract.getPreflight (served by apps/setup) |
| `/tmp/buncanary/bin/bun fmt <each created/edited TS/TSX/MD file>`                                                                                     | ✓ 21 files unchanged; the `.sql` migration has no Prettier parser, left as written                                            |

Targeted `/tmp/buncanary/bin/bun lint --no-script --type-aware` also has **no B10 errors/warnings** in
`packages/nest/schema`, `packages/contracts/bff`, `apps/api/tier/bff` and
`apps/dashboard`. Schema and contracts exit 0; BFF and dashboard still exit non-zero
on files outside B10 (cdn/edge and existing import-order warnings), never on a flags
file.

No commit or push was made.
