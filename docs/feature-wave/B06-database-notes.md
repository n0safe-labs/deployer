# B06 — managed-database branching: integration notes

Branch `rewrite-v3`. This document lists every edit that must be made **outside**
the B06-owned files (schema/contract barrels, module roots, BFF wiring, preview
provisioner, dashboard page). B06 never edits those files; apply these snippets
during integration.

B06-owned files:

- `apps/api/tier/runtime/src/modules/deployment/database/**`
- `packages/contracts/runtime/modules/database/branching.ts`
- `packages/contracts/bff/modules/databases.ts`
- `packages/nest/schema/src/global/runtime/database-branch.ts`
- `packages/nest/schema/migrations/global/20261210141000_0135_database_branches/migration.sql`
- `apps/dashboard/src/domains/databases/branch-model.ts`, `branch-model.spec.ts`,
  `branch-hooks.ts`, `components/database-branch-panel.tsx`

Migration slot owns **0135 only**.

## 1. What a branch is (and is not)

A branch row is a REAL logical database created on the source managed Postgres
instance:

| Mode     | Work                                                                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `live`   | `pg_dump -Fc` the source (or the clone parent branch) to a temp file in the source container, then `pg_restore` into a new database.                                                                                     |
| `backup` | Read the latest `succeeded` execution with a stored artifact, re-check its SHA-256, decrypt it with `PlatformSecret`/`openBackup`, and `base64 -d \| pg_restore --exit-on-error` into the new database.                  |
| `pitr`   | Validated against `PitrService.status()`'s `recoverableFrom`/`recoverableTo`, then refused with `branch_source_unsupported`: the shipped PITR primitive restores a whole-instance volume, not a logical branch database. |

`ready` is written only after the restore command exits 0 **and**
`branchVerifyCommand` confirms the database exists and answers a query. A failed
restore is dropped best-effort and the row keeps `failed` + `last_error`. A
`ready` row whose TTL has elapsed is still returned by the API but with
`usable: false`; the sweeper moves it through `expiring → expired`.

Non-Postgres engines are refused with `engine_unsupported`; there is no generic
MySQL/MariaDB/MongoDB/Redis path.

## 2. Schema registration (shared barrels + ownership)

`packages/nest/schema/src/global/runtime/index.ts` — add one line (alphabetical
is not required; put it beside `managed-database`):

```ts
export * from './database-branch'
```

`packages/nest/schema/src/ownership/table-ownership.ts` — runtime section, beside
`managed_databases: 'runtime',`:

```ts
database_branches: 'runtime',
```

`database_branches` has a **semantic** `source_database_id` reference (no FK), so
it needs no shared-table entry: the runtime is the only writer and reader.

## 3. Runtime module registration

`apps/api/tier/runtime/src/modules/deployment/deployment.module.ts`

```ts
import { DatabaseBranchModule } from './database/database-branch.module'

export class DeploymentDomainModule extends createModuleContext({
    imports: [
        // ... existing imports ...
        DatabaseBranchModule,
    ],
    // ...
}) {}
```

`DatabaseBranchModule` already exports `DatabaseBranchService`; that is what the
preview provisioner yields. `DeploymentDomainModule` does not need to add it to
its own `exports` unless another module imports the deployment module and needs
the branch service.

The branch module provides the shipped tags it reuses (`ManagedDatabaseService`,
`ManagedDatabaseStore`, `PitrStore`, `PitrService`) because
`DatabaseDomainModule` exports `[]` and is not editable. That is deliberate
coupling: branching reads/restores the same rows and artifacts the backup/PITR
services own instead of creating a second store.

## 4. Contract barrel + OpenAPI

`packages/contracts/runtime/modules/database/index.ts`

```ts
import { databaseBranchContract } from './branching'

export * from './branching'

export const databaseContract = oc
    .meta(openapi({ tags: ['Databases'], prefix: '/databases' }))
    .router({
        // ... existing procedures ...
        branches: databaseBranchContract,
    })
```

This is required by the runtime `contract-surface.spec.ts` and by OpenAPI. Until
it is applied, that spec reports the branch controller's routes as "served but
not declared" (see §9); the BFF and dashboard still compile because
`packages/contracts/bff/modules/databases.ts` composes `databaseBranchContract`
directly.

`packages/contracts/bff/index.ts` — **no change**. It already does
`export * from './modules/databases'`, and that module now re-exports the branch
symbols and composes `branches` into `databasesContract`.

## 5. Preview integration (snippet only)

File: `apps/api/tier/runtime/src/modules/deployment/services/preview-run.database.ts`
(out of B06 ownership; do not overwrite the existing empty-database path).

### 5.1 Imports, requirements and resource shape

```ts
import { DatabaseBranchService } from '../database/services/database-branch.service'

export type PreviewDatabaseResource = {
    readonly databaseName: string
    readonly resourceId: string
    readonly containerId: string
    /** The preview run that owns a branch-backed database; null for an empty database. */
    readonly owner: string | null
}

export type PreviewDatabaseRequirements =
    | DockerEngine
    | ManagedDatabaseService
    | ManagedDatabaseStore
    | DatabaseBranchService
    | PlatformSecret
    | RuntimeDatabasePort
    | RuntimeDb
```

### 5.2 `provision`

Keep the existing source lookup and the `seed: 'none'` empty-database path. For
`seed: 'schema'` and `seed: 'latest-backup'`, create a branch instead of copying
the schema / restoring the artifact inline:

```ts
const branches = yield * DatabaseBranchService
const strategy = previewDatabaseSeedStrategy(dependency.seed)

// `none` still creates an empty database: a branch has no empty mode.
if (strategy === 'empty') {
    const create = previewDatabaseCreateCommand(databaseName)
    yield *
        runCommand('Creating the preview database', create.cmd, create.input)
    // ... existing credentials/URL code ...
    return {
        resource: {
            databaseName,
            resourceId: databaseName,
            containerId,
            owner: null,
        },
        link: { DATABASE_URL: url },
    }
}

// A real branch: live for `schema`, backup for `latest-backup`. The branch
// service owns the dump/restore, the status and the cleanup.
const branch =
    yield *
    branches.create({
        projectId: input.projectId,
        sourceDatabaseId: source.id,
        name: previewDatabaseName(input.runId, dependency.serviceId),
        mode: strategy === 'latest-backup' ? 'backup' : 'live',
        createdBy: 'preview',
        metadata: { owner: input.runId, preview: true },
    })
if (!branch.usable) {
    return (
        yield *
        Effect.fail(
            new RuntimeInvalid({
                reason:
                    branch.lastError ??
                    `Preview branch '${branch.name}' is ${branch.status}, not ready`,
            })
        )
    )
}
const credentials = yield * store.findCredentials(source.id)
if (credentials === null) {
    return (
        yield *
        Effect.fail(
            new RuntimeInvalid({
                reason: `Preview dependency '${dependency.key}' has no readable credentials`,
            })
        )
    )
}
const url = databaseConnectionString({
    engine: 'postgres',
    host: managedDatabaseTargetServiceName(source),
    port: source.port,
    databaseName: branch.databaseName,
    username: source.username,
    password: credentials.password,
})
return {
    resource: {
        databaseName: branch.databaseName,
        resourceId: branch.databaseName,
        containerId,
        owner: input.runId,
    },
    link: { DATABASE_URL: url },
}
```

Use `managedDatabaseTargetServiceName` rather than `managedDatabaseServiceName`
so an HA-promoted primary is followed; both are exported by
`database/managed-database.rules`.

A failed branch therefore fails the dependency visibly (`branch.usable` is
false and the runtime sentence is used). It never seeds an empty database and
reports success.

### 5.3 `release`

Only branches whose metadata owner is this run are deleted. An empty database
(`owner: null`) still uses the branch module's own drop primitive for a name the
run created:

```ts
release(resources) {
    return Effect.gen(function* () {
        if (resources.length === 0) return
        const branches = yield* DatabaseBranchService
        const owners = [
            ...new Set(
                resources.flatMap((resource) =>
                    resource.owner === null ? [] : [resource.owner]
                )
            ),
        ]
        for (const owner of owners) {
            yield* branches.deleteOwnedBy(owner).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `preview branch teardown for ${owner} failed: ${String(cause)}`
                    )
                )
            )
        }
        const docker = yield* DockerEngine
        for (const resource of [...resources]
            .filter((resource) => resource.owner === null)
            .reverse()) {
            const drop = previewDatabaseDropCommand(resource.databaseName)
            yield* docker.exec
                .run(resource.containerId, [...drop.cmd], drop.input)
                .pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `Preview database '${resource.databaseName}' was not dropped: ${String(cause)}`
                        )
                    )
                )
        }
    })
}
```

`DatabaseBranchService.deleteOwnedBy(owner)` selects
`metadata->>'owner' = owner` and `deleted_at IS NULL`. It never accepts a
database name from the caller; it re-derives and verifies the name from each row.

## 6. BFF forwarding (snippet only)

The BFF contract already exposes the procedures as
`orpc.databases.branches.{list,listForSource,create,get,delete,clone,expire}`.
The BFF controller and service must forward them to `svc-runtime`.

### 6.1 `apps/api/tier/bff/src/modules/databases/controllers/databases.controller.ts`

Add methods to `DatabasesController` (the existing `contract` is
`bffContract.databases`, so `contract.branches.*` exists). **Declare
`branchList` before `branchGet`**: `GET /databases/branches/list` is a static
sibling of `GET /databases/branches/:branchId`, and Nest registers methods in
definition order.

```ts
@Implement(contract.branches.list)
branchList() {
    return procedure(contract.branches.list)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const databases = yield* DatabasesService
            return yield* databases.branchList(input)
        })
}

@Implement(contract.branches.listForSource)
branchListForSource() {
    return procedure(contract.branches.listForSource)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const databases = yield* DatabasesService
            return yield* databases.branchListForSource(input)
        })
}

@Implement(contract.branches.create)
branchCreate() {
    return procedure(contract.branches.create)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const databases = yield* DatabasesService
            return yield* databases.branchCreate(input)
        })
}

@Implement(contract.branches.get)
branchGet() {
    return procedure(contract.branches.get)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const databases = yield* DatabasesService
            return yield* databases.branchGet(input)
        })
}

@Implement(contract.branches.delete)
branchDelete() {
    return procedure(contract.branches.delete)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const databases = yield* DatabasesService
            return yield* databases.branchDelete(input)
        })
}

@Implement(contract.branches.clone)
branchClone() {
    return procedure(contract.branches.clone)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const databases = yield* DatabasesService
            return yield* databases.branchClone(input)
        })
}

@Implement(contract.branches.expire)
branchExpire() {
    return procedure(contract.branches.expire)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const databases = yield* DatabasesService
            return yield* databases.branchExpire(input)
        })
}
```

### 6.2 `apps/api/tier/bff/src/modules/databases/services/databases.service.ts`

Add the branch client beside `DatabaseClient` and forward each method. This
works even before the runtime barrel (§4) is updated:

```ts
import { databaseBranchContract } from '@deployer/runtime-contracts/modules/database/branching'

type DatabaseBranchClient = ContractRouterClient<typeof databaseBranchContract>
type DatabaseBranchInput<K extends keyof DatabaseBranchClient> = Parameters<
    DatabaseBranchClient[K]
>[0]

function databaseBranchClient() {
    return Effect.gen(function* () {
        const clients = yield* DatabasesClientsPort
        return clients.effectFor('runtime', databaseBranchContract)
    })
}

// in DatabasesServiceImpl:
branchList(input: DatabaseBranchInput<'list'>) {
    return Effect.gen(function* () {
        const runtime = yield* databaseBranchClient()
        return yield* runtime.list(input)
    })
}

branchListForSource(input: DatabaseBranchInput<'listForSource'>) {
    return Effect.gen(function* () {
        const runtime = yield* databaseBranchClient()
        return yield* runtime.listForSource(input)
    })
}

branchCreate(input: DatabaseBranchInput<'create'>) {
    return Effect.gen(function* () {
        const runtime = yield* databaseBranchClient()
        return yield* runtime.create(input)
    })
}

branchGet(input: DatabaseBranchInput<'get'>) {
    return Effect.gen(function* () {
        const runtime = yield* databaseBranchClient()
        return yield* runtime.get(input)
    })
}

branchDelete(input: DatabaseBranchInput<'delete'>) {
    return Effect.gen(function* () {
        const runtime = yield* databaseBranchClient()
        return yield* runtime.delete(input)
    })
}

branchClone(input: DatabaseBranchInput<'clone'>) {
    return Effect.gen(function* () {
        const runtime = yield* databaseBranchClient()
        return yield* runtime.clone(input)
    })
}

branchExpire(input: DatabaseBranchInput<'expire'>) {
    return Effect.gen(function* () {
        const runtime = yield* databaseBranchClient()
        return yield* runtime.expire(input)
    })
}
```

After §4 is applied, the same calls can be written as
`runtime.branches.<method>(input)` on the existing `databaseContract` client;
the dedicated client simply avoids a temporary compile dependency on the barrel.

## 7. Dashboard mount (snippet only)

`apps/dashboard/src/app/(app)/databases/[databaseId]/page.tsx`

```tsx
import { DatabaseBranchPanel } from '@/domains/databases/components/database-branch-panel'

const TABS = ['overview', 'connection', 'backups', 'branches', 'pitr', 'ha'] as const

// SegmentedControl options:
{ value: 'branches', label: 'Branches' },

// render, beside the other tabs:
{state.tab === 'branches' ? (
    <DatabaseBranchPanel database={database} />
) : null}
```

The panel is a client component in `domains/databases/components/`; it reads the
branch list, opens create/clone sheets, confirms delete/expire and renders the
runtime's status verbatim. It does not poll.

## 8. Migration / ownership notes

Migration `20261210141000_0135_database_branches` creates:

- `database_branches` with `mode`/`status` CHECK constraints, no credential
  column and no FK for `source_database_id` (semantic reference);
- a partial unique index on `(source_database_id, name) WHERE deleted_at IS NULL`
  so a deleted branch's name can be reused and history stays visible;
- `(status, expires_at)` for the sweeper and `(project_id, source_database_id)`
  for the screen read.

The Drizzle table lives at
`packages/nest/schema/src/global/runtime/database-branch.ts` and is deliberately
not added to the barrel by B06 (§2).

## 9. Validation

Run sequentially; each command is scoped to B06.

| Command                                                                                     | Result                                                      |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `cd apps/api/tier/runtime && bun --bun x vitest run src/modules/deployment/database`        | 1 file, 70 tests passed                                     |
| `cd packages/nest/schema && bun --bun x vitest run src/__tests__/global-migrations.spec.ts` | 1 file, 4 tests passed                                      |
| `cd apps/dashboard && bun --bun x vitest run src/domains/databases`                         | 11 test files, 34 tests passed                              |
| `cd apps/api/tier/runtime && bun check --no-script`                                         | 0 type errors in 1,058 files                                |
| `cd apps/api/tier/runtime && bun lint`                                                      | exit 0                                                      |
| `cd packages/contracts/bff && bun check --no-script`                                        | 0 type errors in 66 files (declaration build also succeeds) |

An extra `cd apps/dashboard && bun check --no-script` compiles the branch
model/hooks/panel with no errors of their own; the workspace still reports
pre-existing errors in unrelated screen files (none in `domains/databases`).

`src/contract-surface.spec.ts` remains red until §4 is applied: the branch
controller serves `/databases/branches*` routes the unmodified
`databaseContract` does not declare. Do not edit the runtime barrel from B06.
The BFF's `src/orpc/http-surface.spec.ts` also remains red until §6 is applied:
the composed `databasesContract` now promises the seven branch procedures and
the BFF controller does not implement them yet.

After §4, rebuild the runtime contract declarations so the subpath type exists
for consumers that resolve the package's `types` condition:

```bash
cd packages/contracts/runtime && bun --bun run build:types
```

(`branching.ts` is a new file the barrel currently does not reach, so
`pkg-build --types` does not emit `dist/types/modules/database/branching.d.ts`
until §4 makes it reachable.)

## 10. Degraded / refused paths (honest)

- Non-Postgres managed engines: `engine_unsupported`; no shell/tool is guessed.
- PITR: `pitr_unavailable` when disabled or no window; `pitr_target_out_of_window`
  outside it; `branch_source_unsupported` for an otherwise valid request because
  the shipped restore targets a volume, not a logical branch.
- Backup: `backup_missing`, `backup_not_owned`, `backup_not_restorable`,
  `artifact_key_unsafe` — refusal happens before a row is created.
- Restore runs and fails: the row is `failed` with `last_error`; the target
  database is dropped best-effort; `create` returns the failed row.
- Source has no running task / source was deleted: the create row becomes
  `failed`; delete/expire records the failure instead of claiming a drop.
- Quota: at most 10 non-deleted branches per source; TTL 60 s … 30 days; both are
  typed refusals. A `ready` row past its TTL has `usable: false` even before the
  sweeper runs.
- `deleteOwnedBy(owner)` only selects rows whose `metadata->>'owner'` is exactly
  that run id; a preview can never delete another run's branch. The drop name is
  re-derived from the row and refused on mismatch.
