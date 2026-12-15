# B06 — managed object-storage buckets (integration notes)

Status: runtime implementation complete; the snippets below are the exact edits
for files this workstream does not own. No local-volume fallback exists: an
unscoped/unready `s3` binding fails the deployment.

New schema (owned here):

- `storage_buckets` (0134) — `id, project_id, name, backend, endpoint, region,
bucket_name, prefix, force_path_style, access_key_id,
secret_access_key_sealed (encryptedText), revoked_access_key_ids, status,
cors, lifecycle, retention_days, size_bytes, object_count, last_measured_at,
last_error, created_at, updated_at`
- `storage_bucket_usage_samples` (0136) — `bucket_id → storage_buckets(id) on
delete cascade`, `measured_at, size_bytes, object_count`

`revoked_access_key_ids` is a `jsonb string[]` rotation ledger. MinIO STS
credentials expire on their own; the ledger is how the runtime durably refuses
to hand a replaced access key id out again.

---

## 1. Swarm runner — `apps/api/tier/runtime/src/modules/runners/swarm/swarm-runner.helpers.ts`

Replace `buildStorageMounts` with the branch below (add the import from
`.../storage/buckets/storage-binding-env` to `swarm-runner.helpers.ts`):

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

And where the service spec is built in
`swarm-runtime-runner.service.ts` (around `managedLabels` / `env:`), carry the
object-store environment and labels instead of a mount. Its import is:

```ts
import {
    storageBindingEnvironment,
    storageBindingLabels,
} from '../../deployment/storage/buckets/storage-binding-env'
```

```ts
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

## 2. Docker runner — `apps/api/tier/runtime/src/modules/runners/docker/docker-runner.helpers.ts`

`materializeStorageBinding` must return the object-store env too:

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

    // …existing local/volume/nfs branches unchanged…
    return { binds, mounts, environment, labels }
}
```

In `docker-runtime-runner.service.ts`, compute the materialization BEFORE the
environment is sanitized and merge it:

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

## 3. Table ownership — `packages/nest/schema/src/ownership/table-ownership.ts`

Add to the `// ── runtime` block of `TABLE_OWNERSHIP`:

```ts
    // Managed object-storage buckets (B06): runtime provisions, meters and deletes.
    storage_buckets: 'runtime',
    storage_bucket_usage_samples: 'runtime',
```

## 4. BFF contract — `packages/contracts/bff/index.ts`

```ts
import { servicesStorageContract } from './modules/services-storage'

// in the BffContract type:
storageBuckets: typeof servicesStorageContract

// in the oc.router({ … }):
storageBuckets: servicesStorageContract

// at the bottom with the other re-exports:
export * from './modules/services-storage'
```

The BFF controller/service follow `databases.controller.ts` exactly — the BFF
forwards the caller credentials and the runtime's shape, it does not re-check:

```ts
// services/storage-buckets.service.ts
type Client = ContractRouterClient<typeof servicesStorageContract>

function runtimeClient() {
    return Effect.gen(function* () {
        const clients = yield* DatabasesClientsPort // the shared runtime client port
        return clients.effectFor('runtime', servicesStorageContract)
    })
}

// controllers/storage-buckets.controller.ts
const contract = bffContract.storageBuckets
const DELEGATED =
    'the runtime owns project/operator access and every bucket rule; the BFF forwards the caller credentials'

@Controller()
export class StorageBucketsController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.list(input)
            })
    }
    // one identical @Implement per procedure: create/get/delete/rotateCredentials/
    // presignGet/presignPut/cors.get|cors.put|cors.delete/lifecycle.get|put|delete/
    // usage/measure/measureAll/health
}
```

## 5. Compose — MinIO (dev and prod)

New include file (suggested):
`infra/docker/compose/common/storage/minio/docker-compose.config.yml`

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

Add to the API env block (`common/api/docker-compose.config.yml`):

```yaml
# B06: managed buckets. MinIO is the default backend; external S3 uses the
# SAME variables with OBJECT_STORAGE_BACKEND=external-s3 and operator IAM keys.
OBJECT_STORAGE_BACKEND: ${OBJECT_STORAGE_BACKEND:-minio}
OBJECT_STORAGE_ENDPOINT: ${OBJECT_STORAGE_ENDPOINT:-http://minio:9000}
OBJECT_STORAGE_PUBLIC_ENDPOINT: ${OBJECT_STORAGE_PUBLIC_ENDPOINT:-http://localhost:9000}
OBJECT_STORAGE_REGION: ${OBJECT_STORAGE_REGION:-us-east-1}
OBJECT_STORAGE_ACCESS_KEY_ID: ${OBJECT_STORAGE_ACCESS_KEY_ID:-deployer}
OBJECT_STORAGE_SECRET_ACCESS_KEY: ${OBJECT_STORAGE_SECRET_ACCESS_KEY:-deployer-dev-secret}
OBJECT_STORAGE_FORCE_PATH_STYLE: ${OBJECT_STORAGE_FORCE_PATH_STYLE:-true}
```

No bootstrap `mc` step is needed: the runtime creates each bucket with SigV4
(`PUT /<bucket>`), so the root credential only needs bucket-admin rights. If an
operator wants to pre-create the root user/policy by hand, `mc admin user add`
and `mc admin policy attach` are the supported path — the platform never assumes
a bucket exists.

Env governance note (do not edit shared env schemas here): the seven
`OBJECT_STORAGE_*` variables belong in `.env.example`/`.env.template` with the
defaults above. `OBJECT_STORAGE_SECRET_ACCESS_KEY` is a secret and must never be
echoed by a health endpoint or included in an error message. External S3 sets
`OBJECT_STORAGE_BACKEND=external-s3`; per-bucket IAM keys are then supplied on
`POST /storage/buckets` (`credentials.accessKeyId/secretAccessKey`), because the
platform refuses to fabricate credentials for a backend it does not administer.

## 6. Stale specs outside this workstream (must change with the feature)

`storage-provider-registry.service.spec.ts` (the s3 case) — the provider resolves
through `StorageBucketLookupPort`, so the old bare-bucket success assertion is
invalid. The new expectation is either an explicit fail-closed assertion, or a
provided lookup:

```ts
import { Effect } from 'effect'
import { StorageBucketLookupPort } from './buckets/bucket-lookup.port'

const binding = await runPromiseUnwrapped(
    live.resolveStorageBinding(input).pipe(
        Effect.provideService(StorageBucketLookupPort, {
            resolveForDeployment: () =>
                Effect.succeed({
                    bucketId: '11111111-1111-4111-8111-111111111111',
                    name: 'deployer-artifacts',
                    bucketName: 'deployer-artifacts',
                    endpoint: 'https://objects.example.com',
                    region: 'eu-west-3',
                    prefix: null,
                    forcePathStyle: true,
                    accessKeyId: 'ACCESSKEY',
                }),
        })
    )
)
expect(binding.metadata).toMatchObject({ delivery: 'object-store' })
```

`swarm-runtime-runner.service.spec.ts` — the test named
"mounts the service volume for a non-volume binding instead of failing" is the
behaviour this feature removes. Its replacement:

```ts
it('fails an s3 binding without object-store metadata', async () => {
    await expect(
        run(
            service.executeRuntime({
                ...baseInput,
                storageBinding: {
                    storageType: 's3',
                    autoRedeployOnUpdate: false,
                    updateStrategy: 'manual_update_button',
                    mountPath: '/workspace',
                    metadata: {},
                },
            })
        )
    ).rejects.toBeInstanceOf(RuntimeInvalid)
})

it('delivers an object-store binding with no mount and the bucket env', async () => {
    await run(
        service.executeRuntime({
            ...baseInput,
            storageBinding: {
                storageType: 's3',
                autoRedeployOnUpdate: false,
                updateStrategy: 'manual_update_button',
                mountPath: '/workspace',
                metadata: {
                    delivery: 'object-store',
                    bucketId: '11111111-1111-4111-8111-111111111111',
                    bucketName: 'tenant-bucket',
                    endpoint: 'https://objects.example.com',
                    region: 'eu-west-1',
                    prefix: 'app',
                    forcePathStyle: true,
                    credentialAccessKeyId: 'ACCESSKEY',
                },
            },
        })
    )
    const spec = swarmServices.create.mock.calls.at(-1)?.[0]
    expect(JSON.stringify(spec)).not.toContain('deployer-storage-')
    expect(JSON.stringify(spec)).toContain(
        'DEPLOYER_STORAGE_BUCKET=tenant-bucket'
    )
})
```

## 7. Packaging follow-up (outside owned files)

`packages/contracts/runtime/pkg-build.config.ts` lists its declaration entries
explicitly. Add `'modules/storage-buckets.ts'` there when the package is next
rebuilt so `dist/types/modules/storage-buckets.d.ts` exists for consumers that
resolve only the `types` condition. Runtime and BFF type-check today resolve the
source module through the package's `import` condition.

## 8. Degraded paths (honest outcomes, not fake success)

- MinIO without `OBJECT_STORAGE_ENDPOINT` or the root credential pair: every
  bucket operation fails with `ObjectStorageUnavailable`; a deployment binding
  fails with `RuntimeInvalid`; no local volume is used.
- External S3: create requires operator-supplied IAM keys; credential rotation
  returns `ObjectStorageUnavailable` (rotate in IAM and re-create the binding).
- MinIO credential issuance uses STS `AssumeRole` with an inline policy limited
  to `arn:aws:s3:::<bucket>` and `.../<prefix>/*`. The returned credential is
  temporary (max 7 days); `revokeBucketCredentials` reports the backend's
  unsupported per-key revoke and the runtime records the replaced id in
  `revoked_access_key_ids`.
- The sealed credential is `{"secretAccessKey":"…","sessionToken":"…"}` for a
  temporary credential and stays write-only; no procedure returns it.
