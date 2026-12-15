# B06 — data services: integration notes

Branch `rewrite-v3`. This file lists every change that could **not** be made inside the
B06-owned paths because the file is shared with the other workstreams or is a
root/generated file, plus the wiring that connects the three features.

- Migration slots owned by B06: **0134, 0135, 0136 ONLY**.
    - `20261210140000_0134_storage_buckets`
    - `20261210141000_0135_database_branches`
    - `20261210142000_0136_storage_bucket_usage_samples`
      They sort strictly after the B01–B05 slots and before the later 0137/0138 work; the
      ordering is verified by `packages/nest/schema/src/__tests__/global-migrations.spec.ts`.
- No B06 edit was made to the fixed shared list: `apps/api/tier/*/src/app.module.ts`,
  `packages/nest/schema/src/index.ts`, `packages/nest/schema/src/global/{runtime,project}/index.ts`,
  `packages/nest/schema/src/ownership/table-ownership.ts`, `packages/contracts/bff/index.ts`,
  root `package.json` / `bun.lock` / `turbo.json`, `infra/**`, dashboard nav/shell files.
- Supporting detail and the longer bodies:
  [`B06-storage-notes.md`](./B06-storage-notes.md),
  [`B06-database-notes.md`](./B06-database-notes.md),
  [`B06-import-notes.md`](./B06-import-notes.md).

## 1. New tables and ownership

| Table                          | Owner     | Migration                                          | Written by                          |
| ------------------------------ | --------- | -------------------------------------------------- | ----------------------------------- |
| `storage_buckets`              | `runtime` | `20261210140000_0134_storage_buckets`              | svc-runtime storage-bucket service  |
| `storage_bucket_usage_samples` | `runtime` | `20261210142000_0136_storage_bucket_usage_samples` | svc-runtime storage-bucket metering |
| `database_branches`            | `runtime` | `20261210141000_0135_database_branches`            | svc-runtime branch service          |

`storage_bucket_usage_samples.bucket_id → storage_buckets(id) ON DELETE CASCADE`.
`database_branches.source_database_id` is a **semantic** reference to
`managed_databases.id` (no FK): branch history outlives a removed source row.

### 1.1 `packages/nest/schema/src/ownership/table-ownership.ts`

Add to the **runtime** section (beside `managed_databases: 'runtime'`):

```ts
    // B06: first-class object-storage buckets. The row is the platform's record
    // of a bucket that exists on the configured S3/MinIO backend; a row without
    // a live bucket is `failed`, never `ready`. Usage samples are the metering
    // history, written by the same service.
    storage_buckets: 'runtime',
    storage_bucket_usage_samples: 'runtime',
    // B06: preview/live database branches. A branch is a real logical database
    // on the source instance (dump/restore), not a copy-on-write view. The row
    // is the lifecycle record (owner, expiry, honest restore status).
    database_branches: 'runtime',
```

No `SHARED_TABLES` entry is needed: runtime is the only writer and reader.

### 1.2 Schema barrels

`packages/nest/schema/src/global/runtime/index.ts` — add beside `managed-database`:

```ts
export * from './database-branch'
```

`storage_bucket` lives under `packages/nest/schema/src/global/platform/storage-bucket.ts`;
the platform barrel already exports it (that barrel is not on the shared list and was
edited by B06).

## 2. Runtime contract registration

### 2.1 Database branches (APPLIED)

`packages/contracts/runtime/modules/database/index.ts` exports the branch module as a
**sibling** contract:

```ts
export * from './branching'
```

It must NOT be nested inside `databaseContract`: both routers carry the `/databases`
prefix, so `branches: databaseBranchContract` inside `databaseContract` produced
`/databases/databases/...`. `apps/api/tier/runtime/src/contract-surface.spec.ts` adds it
as a top-level router entry instead:

```ts
import { databaseBranchContract } from '@deployer/runtime-contracts/modules/database/branching'

const contract = oc.router({
    // ... existing entries ...
    databaseBranches: databaseBranchContract,
})
```

`packages/contracts/bff/modules/databases.ts` still composes
`branches: databaseBranchContract` under the BFF's `databases` namespace, which is
correct because that composed router does not carry the `/databases` prefix itself.

### 2.2 Storage buckets

`apps/api/tier/runtime/src/contract-surface.spec.ts` — the storage bucket controller is
served but not in the composed contract yet:

```ts
import { storageBucketContract } from '@deployer/runtime-contracts/modules/storage-buckets'

const contract = oc.router({
    // ... existing entries ...
    storageBuckets: storageBucketContract,
})
```

`packages/contracts/runtime/pkg-build.config.ts` — add the new entry so a built package
emits `dist/types/modules/storage-buckets.d.ts`:

```ts
    entries: [
        // ...existing entries...
        'modules/storage-buckets.ts',
    ],
```

(`modules/database/branching.ts` becomes reachable through the database barrel in 2.1,
so no separate entry is needed.)

## 3. Runtime module registration (APPLIED)

`apps/api/tier/runtime/src/modules/deployment/deployment.module.ts` is edited by B06:

```ts
import { DatabaseBranchModule } from './database/database-branch.module'
import { StorageBucketsModule } from './storage/buckets/storage-buckets.module'

// imports array:
        StorageBucketsModule,
        DatabaseBranchModule,
```

`StorageBucketsModule` provides `StorageBucketLookupPort`, which the `s3` storage
provider yields when it resolves a deployment binding. `DatabaseBranchModule` exports
`DatabaseBranchService` for the preview provisioner.

## 4. Deploy path: object-store binding, no volume fallback

The provider already resolves a managed bucket and the binding metadata is
`delivery: 'object-store'`. The runner must deliver environment/labels, not a mount.

### 4.1 `apps/api/tier/runtime/src/modules/runners/swarm/swarm-runner.helpers.ts`

```ts
import { requireObjectStoreBindingMetadata } from '../../deployment/storage/buckets/storage-binding-env'

export function buildStorageMounts(
    input: RuntimeExecutionInput
): SwarmServiceSpecInput['mounts'] {
    const binding = input.storageBinding
    if (!binding) return []

    if (binding.storageType === 's3') {
        // Object-store delivery: no volume and no host path. This throws
        // RuntimeInvalid when the binding has no delivery/bucket metadata, so an
        // old name-only s3 binding can never be mounted as a volume.
        requireObjectStoreBindingMetadata(binding)
        return []
    }

    return [
        {
            type: 'volume',
            source: `deployer-storage-${input.deployment.serviceId}`,
            target: binding.mountPath,
            readOnly: false,
        },
    ]
}
```

And in `apps/api/tier/runtime/src/modules/runners/swarm/swarm-runtime-runner.service.ts`
where the service spec is built:

```ts
import {
    storageBindingEnvironment,
    storageBindingLabels,
} from '../../deployment/storage/buckets/storage-binding-env'

const objectStoreBinding =
    input.storageBinding?.storageType === 's3' ? input.storageBinding : null
const storageEnvironment =
    objectStoreBinding === null ? {} : storageBindingEnvironment(objectStoreBinding)
const storageLabels =
    objectStoreBinding === null ? {} : storageBindingLabels(objectStoreBinding)

// env:
env: sanitizeEnvironmentVariables({
    ...executorOptions?.environmentVariables,
    ...storageEnvironment,
}),
// labels:
labels: { ...managedLabels, ...storageLabels },
```

### 4.2 `apps/api/tier/runtime/src/modules/runners/docker/docker-runner.helpers.ts`

Extend `materializeStorageBinding` to return the environment and handle `s3` before the
`local` branch:

```ts
export function materializeStorageBinding(
    storageBinding: DeploymentStorageBinding | null | undefined
): {
    binds: string[]
    mounts: Docker.MountSettings[]
    environment: Record<string, string>
    labels: Record<string, string>
} {
    if (!storageBinding) {
        return { binds: [], mounts: [], environment: {}, labels: {} }
    }

    const environment: Record<string, string> = {}
    const labels: Record<string, string> = {
        'deployer.storage.type': storageBinding.storageType,
        'deployer.storage.mount_path': storageBinding.mountPath,
        'deployer.storage.update_strategy': storageBinding.updateStrategy,
        'deployer.storage.auto_redeploy_on_update': String(
            storageBinding.autoRedeployOnUpdate
        ),
    }

    if (storageBinding.storageType === 's3') {
        // No bind, no mount: the workload talks to the bucket. Throws
        // RuntimeInvalid for an unscoped s3 binding instead of falling through.
        Object.assign(environment, storageBindingEnvironment(storageBinding))
        Object.assign(labels, storageBindingLabels(storageBinding))
        return { binds: [], mounts: [], environment, labels }
    }

    // …the existing local/volume/nfs branches, returning `environment` too…
    return { binds, mounts, environment, labels }
}
```

In `apps/api/tier/runtime/src/modules/runners/docker/docker-runtime-runner.service.ts`,
compute the materialization BEFORE the environment is sanitized and merge it:

```ts
const storageMaterialization: ReturnType<typeof materializeStorageBinding> =
    yield *
    Effect.try({
        try: () => materializeStorageBinding(storageBinding),
        catch: (cause) => cause,
    })
const sanitizedEnvironmentVariables = sanitizeEnvironmentVariables({
    ...executorOptions?.environmentVariables,
    ...storageMaterialization.environment,
})
Object.assign(managedLabels, storageMaterialization.labels)
```

### 4.3 Tests that must change with the feature

`storage-provider-registry.service.spec.ts` is updated by B06 (lookup port provided,
object-store metadata asserted, plus a no-port fail-closed case). The runner specs below
are outside B06 ownership and must be replaced when 4.1/4.2 land:

- `swarm-runtime-runner.service.spec.ts` — “mounts the service volume for a non-volume
  binding” is the removed behaviour. Replace with:
    - an s3 binding without object-store metadata → rejects `RuntimeInvalid`;
    - an object-store binding → no `deployer-storage-` volume and
      `DEPLOYER_STORAGE_BUCKET=<bucket>` in the service spec.
- any docker runner assertion that expects s3 to produce no env; s3 now returns
  `environment` from `materializeStorageBinding`.

## 5. BFF wiring (APPLIED)

### 5.1 Storage buckets

`packages/contracts/bff/index.ts`:

```ts
import { servicesStorageContract } from './modules/services-storage'

// in BffContractShape:
storageBuckets: typeof servicesStorageContract

// in the oc.router({ … }):
storageBuckets: servicesStorageContract

// with the other re-exports:
export * from './modules/services-storage'
```

Applied as `apps/api/tier/bff/src/modules/storage-buckets/` with its own runtime-client
port (the databases port is module-local), registered in `bff.module.ts` beside
`DatabasesModule`:

```ts
// apps/api/tier/bff/src/modules/storage-buckets/storage-buckets.ports.ts
import { Context } from 'effect'
import type { ServiceClientRegistry } from '@/clients/service-registry'

export class StorageBucketClientsPort extends Context.Service<
    StorageBucketClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/StorageBucketClientsPort') {}
```

Bind it in the module with `{ provide: StorageBucketClientsPort, useExisting:
ServiceClientRegistry }` (same as `DatabasesClientsPort`), then implement one
`@Implement(contract.storageBuckets.<procedure>)` per procedure, forwarding the caller's
credentials and the runtime's shape — no BFF re-check:

```ts
const contract = bffContract.storageBuckets
const DELEGATED =
    'the runtime owns project/operator access and every bucket rule; the BFF forwards the caller credentials'

function runtimeClient() {
    return Effect.gen(function* () {
        const clients = yield* StorageBucketClientsPort
        return clients.effectFor('runtime', contract)
    })
}
```

Procedures to wire (one identical method each): `list`, `create`, `get`, `delete`,
`rotateCredentials`, `presignGet`, `presignPut`, `cors.get`, `cors.put`, `cors.delete`,
`lifecycle.get`, `lifecycle.put`, `lifecycle.delete`, `usage`, `measure`, `measureAll`,
`health`.

### 5.2 Database branches

The BFF contract is already `packages/contracts/bff/modules/databases.ts`
(`databasesContract.branches`, seven procedures). Wire the BFF controller in
`apps/api/tier/bff/src/modules/databases/controllers/databases.controller.ts` —
**declare `branchList` before `branchGet`** because `GET /databases/branches/list` is a
static sibling of `GET /databases/branches/:branchId`:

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
branchDelete() { /* same shape → databases.branchDelete(input) */ }

@Implement(contract.branches.clone)
branchClone() { /* same shape → databases.branchClone(input) */ }

@Implement(contract.branches.expire)
branchExpire() { /* same shape → databases.branchExpire(input) */ }
```

Service side (`apps/api/tier/bff/src/modules/databases/services/databases.service.ts`):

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

// in DatabasesServiceImpl, seven methods:
branchList(input: DatabaseBranchInput<'list'>) {
    return Effect.gen(function* () {
        const runtime = yield* databaseBranchClient()
        return yield* runtime.list(input)
    })
}
// branchListForSource / branchCreate / branchGet / branchDelete / branchClone /
// branchExpire are the same shape with `runtime.<method>`.
```

### 5.3 Provider import apply/live

`apps/api/tier/bff/package.json` does not declare `@deployer/deployer-config`; add:

```json
"@deployer/deployer-config": "*",
```

The BFF contract is already wired: `packages/contracts/bff/modules/services.ts` mounts
`importConfig: importConfigContract`, so `orpc.services.importConfig.*` exists and
`packages/contracts/bff/index.ts` needs **no** change.

Create
`apps/api/tier/bff/src/modules/services/services/service-import.service.ts` with the
`Context.Service` + `static live` class from
[`B06-import-notes.md` §2](./B06-import-notes.md#2-bff-service--exact-imports-and-bodies)
(`preview`, `apply`, `live`; server re-parse; plan-hash refusal; placeholder refusal;
token never logged). Add the three controller methods there as well:

```ts
import { ServiceImportService } from './services/service-import.service'

@Implement(contract.importConfig.preview)
importPreview() {
    return procedure(contract.importConfig.preview)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const service = yield* ServiceImportService
            return yield* service.preview(input)
        })
}

@Implement(contract.importConfig.apply)
importApply() {
    return procedure(contract.importConfig.apply)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const service = yield* ServiceImportService
            return yield* service.apply(input)
        })
}

@Implement(contract.importConfig.live)
importLive() {
    return procedure(contract.importConfig.live)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const service = yield* ServiceImportService
            return yield* service.live(input)
        })
}
```

Applied by registering the provider in
`apps/api/tier/bff/src/modules/services/services.module.ts` (the existing
`ServicesModule` is already imported by `bff.module.ts`, so no new module/registration
line is needed):

```ts
import { ServiceImportService } from './services/service-import.service'

// providers:
{ provide: ServiceImportService, useClass: ServiceImportService.live },

// createModuleContext(...,) argument list: add ServiceImportService
```

`ProjectReadsPort` is already provided by `ProjectsModule`; the `apply` body calls
`projects.effect.manifest.plan` then `manifest.apply` with the server-returned
`planHash`, so a moved plan is refused by svc-project. The rollback snapshot is a
`deployer.yaml` and is re-applied through the same path; `importConfigToManifest`
converts it.

## 6. Infra: MinIO by default

Add
`infra/docker/compose/common/storage/minio/docker-compose.config.yml` (include from the
dev/prod service files):

```yaml
services:
    minio:
        image: minio/minio:RELEASE.2025-04-22T22-12-26Z
        command: server /data --console-address ":9001"
        restart: unless-stopped
        environment:
            MINIO_ROOT_USER: ${OBJECT_STORAGE_ACCESS_KEY_ID:-deployer}
            MINIO_ROOT_PASSWORD: ${OBJECT_STORAGE_SECRET_ACCESS_KEY:-deployer-dev-secret}
        volumes:
            - deployer-minio-data:/data
        healthcheck:
            test:
                ['CMD', 'curl', '-f', 'http://localhost:9000/minio/health/live']
            interval: 10s
            timeout: 5s
            retries: 10
            start_period: 10s

volumes:
    deployer-minio-data:
```

API environment block (same file that carries the other API env):

```yaml
OBJECT_STORAGE_BACKEND: ${OBJECT_STORAGE_BACKEND:-minio}
OBJECT_STORAGE_ENDPOINT: ${OBJECT_STORAGE_ENDPOINT:-http://minio:9000}
OBJECT_STORAGE_PUBLIC_ENDPOINT: ${OBJECT_STORAGE_PUBLIC_ENDPOINT:-http://localhost:9000}
OBJECT_STORAGE_REGION: ${OBJECT_STORAGE_REGION:-us-east-1}
OBJECT_STORAGE_ACCESS_KEY_ID: ${OBJECT_STORAGE_ACCESS_KEY_ID:-deployer}
OBJECT_STORAGE_SECRET_ACCESS_KEY: ${OBJECT_STORAGE_SECRET_ACCESS_KEY:-deployer-dev-secret}
OBJECT_STORAGE_FORCE_PATH_STYLE: ${OBJECT_STORAGE_FORCE_PATH_STYLE:-true}
```

No bootstrap `mc` step is required: the runtime creates buckets with SigV4 `PUT
/<bucket>`. External S3 uses the same variables with
`OBJECT_STORAGE_BACKEND=external-s3` and operator IAM keys. The secret is never echoed by
health endpoints or errors. Add the seven variables to `.env.example`/`.env.template`
with these defaults (governance note; no shared env schema edit here).

## 7. Dashboard mount points (APPLIED)

- Provider import: implemented under `apps/dashboard/src/app/(app)/import/**`; it calls
  `orpc.services.importConfig.*`, so no shell/nav change is needed.
- Database branches:
  `apps/dashboard/src/app/(app)/databases/[databaseId]/page.tsx` now imports
  `DatabaseBranchPanel`, adds `branches` to `TABS` and the `SegmentedControl`, and
  renders `<DatabaseBranchPanel database={database} />` before the PITR tab. The panel
  is a client component and reads the runtime status verbatim.

## 8. Preview database integration (APPLIED)

`apps/api/tier/runtime/src/modules/deployment/services/preview-run.database.ts`.
`DatabaseBranchModule` exports `DatabaseBranchService` and the shipped tags it needs, so
the preview provisioner yields it directly.

Provision: keep the `seed: 'none'` empty-database path; for `schema` and
`latest-backup` create a real branch instead of the inline copy/restore:

```ts
const branches = yield * DatabaseBranchService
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
```

The returned link uses the source credentials read through `store.findCredentials` and
`managedDatabaseTargetServiceName(source)` (HA-aware) with the branch database name; it
never serializes the password. Set `PreviewDatabaseResource.owner = input.runId` for a
branch and `null` for the empty database.

Release: only delete branches owned by the run:

```ts
const owners = [
    ...new Set(resources.flatMap((r) => (r.owner === null ? [] : [r.owner]))),
]
for (const owner of owners) {
    yield *
        branches.deleteOwnedBy(owner).pipe(Effect.catchCause(() => Effect.void))
}
```

An empty database (`owner: null`) is dropped with the existing
`previewDatabaseDropCommand` for a name this run created. A failed branch fails the
dependency visibly; it never seeds an empty DB and reports success. Full bodies:
[`B06-database-notes.md` §5](./B06-database-notes.md#5-preview-integration-snippet-only).

## 9. Degraded paths (honest, not silent)

- No `OBJECT_STORAGE_*` backend or root credential → bucket create/list/presign and every
  `s3` deployment binding fail with an explicit unavailability/`RuntimeInvalid` error;
  nothing falls back to a volume.
- External S3 with no MinIO admin credential → bucket CRUD/presign work with the
  operator-provided backend credentials; per-bucket credential issuance reports
  `unsupported` (IAM is operator-managed). MinIO per-key revoke is unsupported; the
  runtime records the replaced access key id in `revoked_access_key_ids` and temporary
  STS credentials expire on their own.
- No provider token → file-first Heroku/Render/Vercel/Fly import still works; the live
  path reports a rejected token (401/403) without retrying or echoing it.
- Non-Postgres managed database → branching is refused with `engine_unsupported`.
- PITR branch target → validated against the shipped `PitrService.status()` window, then
  refused with `branch_source_unsupported` because the shipped PITR primitive restores a
  whole-instance volume, not a logical branch database. No PITR SQL is duplicated.
- No backup artifact / non-succeeded artifact / unsafe artifact path → refused before a
  row exists; a restore failure leaves the row `failed` with `last_error`, never `ready`.

## 10. Validation status

Green after applying the integration:

- `packages/nest/schema` ownership + global-migrations specs — 17 passed.
- `apps/api/tier/runtime` `contract-surface.spec.ts` — 3 passed.
- `apps/api/tier/runtime` storage + database + docker/swarm runner specs — 196 passed.
- `apps/api/tier/bff` `http-surface.spec.ts` + databases/services specs — 32 passed.
- `packages/contracts/runtime`, `packages/contracts/bff` and `packages/deployer-config`
  type-check clean.
- dashboard type-check and the import/branch model tests pass.
- `bun.lock` gained one line for the BFF's `@deployer/deployer-config` workspace dependency.
- `bun --bun scripts/check-abort-signal.ts` no longer reports either B06 block
  (`database-branch.service.ts` uses `fromAbortable` + `readFile(..., { signal })`;
  `service-import.service.ts` threads the fiber signal through `fetchLiveImport`).
  The gate still fails on three concurrent non-B06 blocks in
  `apps/api/tier/identity/.../audit-retention.repository.ts` and
  `apps/api/tier/runtime/.../runtime-log-retention.service.ts`.

`apps/api/tier/runtime`, `apps/api/tier/bff` and `apps/dashboard` all finish
`bun check --no-script` with 0 type errors after the shared tree settled.
