import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import type { S3Fetch, S3FetchResponse } from '@deployer/capabilities'

import {
    RuntimeConflict,
    RuntimeInvalid,
} from '../../../../core/runtime.errors'

import { BucketCredentialIssuerPort } from './bucket-credential-issuer.port'
import { BucketS3Transport } from './bucket-s3-transport.port'
import { ObjectStorageConfigPort } from './object-storage-config.port'
import { ObjectStorageUnavailable } from './object-storage-unavailable.error'
import { StorageBucketRepository } from './storage-bucket.repository'
import { StorageBucketService } from './storage-bucket.service'

import type { BucketCredentialIssuer } from './minio-admin/minio-admin.client'
import type { ObjectStorageConfig } from './object-storage/object-storage.config'
import type {
    StorageBucketCredentialRecord,
    StorageBucketListFilter,
    StorageBucketRepositoryShape,
    StorageBucketUpdate,
} from './storage-bucket.repository'

const NOW = new Date('2026-01-02T03:04:05.000Z')
const BUCKET_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_PROJECT_ID = '33333333-3333-4333-8333-333333333333'

const CONFIG: ObjectStorageConfig = {
    backend: 'minio',
    endpoint: 'http://minio:9000',
    publicEndpoint: 'https://objects.example.com',
    region: 'us-east-1',
    forcePathStyle: true,
    accessKeyId: 'ROOT',
    secretAccessKey: 'ROOTSECRET',
    available: true,
    reason: null,
}

const UNAVAILABLE: ObjectStorageConfig = {
    ...CONFIG,
    endpoint: null,
    publicEndpoint: null,
    accessKeyId: null,
    secretAccessKey: null,
    available: false,
    reason: 'OBJECT_STORAGE_ENDPOINT is required',
}

function response(status: number, body = ''): S3FetchResponse {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        text: () => Promise.resolve(body),
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    }
}

function recordingFetch(handler: (url: string) => S3FetchResponse) {
    const calls: string[] = []
    const fetch: S3Fetch = (url, init) => {
        calls.push(`${init.method} ${url}`)
        return Promise.resolve(handler(url))
    }
    return { fetch, calls }
}

type FakeState = {
    readonly rows: Map<string, StorageBucketCredentialRecord>
    inserts: number
    readonly updates: StorageBucketUpdate[]
}

function createRepository(
    options: {
        readonly projectId?: string | null
        readonly seed?: StorageBucketCredentialRecord[]
    } = {}
) {
    const state: FakeState = {
        rows: new Map((options.seed ?? []).map((row) => [row.id, row])),
        inserts: 0,
        updates: [],
    }

    const repository: StorageBucketRepositoryShape = {
        insert: (input) =>
            Effect.sync(() => {
                state.inserts += 1
                const now = new Date()
                const row: StorageBucketCredentialRecord = {
                    id: BUCKET_ID,
                    projectId: input.projectId,
                    name: input.name,
                    backend: input.backend,
                    endpoint: input.endpoint,
                    region: input.region,
                    bucketName: input.bucketName,
                    prefix: input.prefix,
                    forcePathStyle: input.forcePathStyle,
                    accessKeyId: input.accessKeyId,
                    hasSecret: input.sealedSecret.trim() !== '',
                    status: input.status,
                    cors: input.cors,
                    lifecycle: input.lifecycle,
                    retentionDays: input.retentionDays,
                    sizeBytes: 0,
                    objectCount: 0,
                    lastMeasuredAt: null,
                    lastError: null,
                    createdAt: now,
                    updatedAt: now,
                    sealedSecret: input.sealedSecret,
                    revokedAccessKeyIds: [],
                }
                state.rows.set(row.id, row)
                return row
            }),
        findById: (id) => Effect.sync(() => state.rows.get(id) ?? null),
        findByIdWithCredential: (id) =>
            Effect.sync(() => state.rows.get(id) ?? null),
        findByName: (name) =>
            Effect.sync(
                () =>
                    [...state.rows.values()].find((row) => row.name === name) ??
                    null
            ),
        findByBackendBucket: (endpoint, bucketName) =>
            Effect.sync(
                () =>
                    [...state.rows.values()].find(
                        (row) =>
                            row.endpoint === endpoint &&
                            row.bucketName === bucketName
                    ) ?? null
            ),
        findServiceProjectId: () =>
            Effect.succeed(
                options.projectId === undefined ? PROJECT_ID : options.projectId
            ),
        list: (filter: StorageBucketListFilter) =>
            Effect.sync(() => {
                const data = [...state.rows.values()].filter(
                    (row) =>
                        (filter.projectId === undefined ||
                            row.projectId === filter.projectId) &&
                        (filter.status === undefined ||
                            row.status === filter.status)
                )
                return { data, total: data.length }
            }),
        update: (id, patch) =>
            Effect.gen(function* () {
                const current = state.rows.get(id)
                if (current === undefined) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Storage bucket "${id}" was not found`,
                        })
                    )
                }
                state.updates.push(patch)
                const next: StorageBucketCredentialRecord = {
                    ...current,
                    ...(patch.accessKeyId === undefined
                        ? {}
                        : { accessKeyId: patch.accessKeyId }),
                    ...(patch.sealedSecret === undefined
                        ? {}
                        : {
                              sealedSecret: patch.sealedSecret,
                              hasSecret: patch.sealedSecret.trim() !== '',
                          }),
                    ...(patch.revokedAccessKeyIds === undefined
                        ? {}
                        : {
                              revokedAccessKeyIds: patch.revokedAccessKeyIds,
                          }),
                    ...(patch.status === undefined
                        ? {}
                        : { status: patch.status }),
                    ...(patch.cors === undefined ? {} : { cors: patch.cors }),
                    ...(patch.lifecycle === undefined
                        ? {}
                        : { lifecycle: patch.lifecycle }),
                    ...(patch.retentionDays === undefined
                        ? {}
                        : { retentionDays: patch.retentionDays }),
                    ...(patch.lastError === undefined
                        ? {}
                        : { lastError: patch.lastError }),
                    updatedAt: new Date(),
                }
                state.rows.set(id, next)
                return next
            }),
        recordUsage: (id, usage) =>
            Effect.sync(() => {
                const current = state.rows.get(id)
                if (current === undefined) throw new Error('missing row')
                const next = {
                    ...current,
                    sizeBytes: usage.sizeBytes,
                    objectCount: usage.objectCount,
                    lastMeasuredAt: usage.measuredAt,
                }
                state.rows.set(id, next)
                return next
            }),
        listUsageSamples: () => Effect.succeed([]),
        measurementCandidates: () => Effect.succeed([...state.rows.values()]),
        remove: (id) => Effect.sync(() => state.rows.delete(id)),
    }

    return { state, repository }
}

function readyRow(
    overrides: Partial<StorageBucketCredentialRecord> = {}
): StorageBucketCredentialRecord {
    return {
        id: BUCKET_ID,
        projectId: PROJECT_ID,
        name: 'tenant-bucket',
        backend: 'minio',
        endpoint: 'http://minio:9000',
        region: 'us-east-1',
        bucketName: 'tenant-bucket',
        prefix: 'app',
        forcePathStyle: true,
        accessKeyId: 'ACCESSKEY',
        hasSecret: true,
        status: 'ready',
        cors: null,
        lifecycle: null,
        retentionDays: null,
        sizeBytes: 10,
        objectCount: 1,
        lastMeasuredAt: NOW,
        lastError: null,
        createdAt: NOW,
        updatedAt: NOW,
        sealedSecret: '{"secretAccessKey":"BUCKETSECRET"}',
        revokedAccessKeyIds: [],
        ...overrides,
    }
}

function issuer(
    overrides: Partial<BucketCredentialIssuer> = {}
): BucketCredentialIssuer {
    return {
        issueBucketCredentials: () =>
            Promise.resolve({
                ok: true,
                policy: '{}',
                credentials: {
                    accessKeyId: 'MINTEDKEY',
                    secretAccessKey: 'MINTEDSECRET',
                    sessionToken: 'SESSION',
                    expiresAt: null,
                },
            }),
        revokeBucketCredentials: () =>
            Promise.resolve({
                ok: false,
                unsupported: true,
                reason: 'expires',
            }),
        ...overrides,
    }
}

function run<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    deps: {
        readonly repository: StorageBucketRepositoryShape
        readonly config: ObjectStorageConfig
        readonly fetch: S3Fetch
        readonly credentials?: BucketCredentialIssuer
    }
): Promise<A> {
    // The fake repository's methods carry the real tag's DatabasePort requirement
    // in their types even though the fake never touches a database; the context
    // below provides every collaborator the service actually yields.
    return runPromiseUnwrapped(
        effect.pipe(
            Effect.provideService(StorageBucketRepository, deps.repository),
            Effect.provideService(ObjectStorageConfigPort, deps.config),
            Effect.provideService(BucketS3Transport, {
                fetch: deps.fetch,
                now: () => NOW,
            }),
            Effect.provideService(
                BucketCredentialIssuerPort,
                deps.credentials ?? issuer()
            )
        ) as unknown as Effect.Effect<A, E>
    )
}

describe('StorageBucketService creation', () => {
    it('fails closed before a row exists when object storage is not configured', async () => {
        const { state, repository } = createRepository()
        const service = StorageBucketService.live
        const error = await run(service.create({ name: 'tenant-bucket' }), {
            repository,
            config: UNAVAILABLE,
            fetch: recordingFetch(() => response(200)).fetch,
        }).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(ObjectStorageUnavailable)
        expect(state.inserts).toBe(0)
    })

    it('creates the bucket, mints the credential and only then becomes ready', async () => {
        const { state, repository } = createRepository()
        const { fetch, calls } = recordingFetch(() => response(200))
        const service = StorageBucketService.live

        const view = await run(
            service.create({
                name: 'tenant-bucket',
                prefix: '/app/',
                cors: [
                    {
                        allowedOrigins: ['https://console.example.com'],
                        allowedMethods: ['GET'],
                    },
                ],
                retentionDays: 30,
            }),
            { repository, config: CONFIG, fetch }
        )

        expect(view.status).toBe('ready')
        expect(view.accessKeyId).toBe('MINTEDKEY')
        expect(view.hasSecret).toBe(true)
        expect(view.prefix).toBe('app')
        expect(view.endpoint).toBe('https://objects.example.com')
        expect(view.retentionDays).toBe(30)
        expect(view.cors).toEqual([
            {
                allowedOrigins: ['https://console.example.com'],
                allowedMethods: ['GET'],
            },
        ])
        expect(view.lastError).toBeNull()
        expect(JSON.stringify(view)).not.toContain('MINTEDSECRET')
        expect(view).not.toHaveProperty('sealedSecret')
        expect(state.inserts).toBe(1)
        expect(state.rows.get(BUCKET_ID)?.sealedSecret).toContain(
            'MINTEDSECRET'
        )
        expect(
            calls.some((call) =>
                call.includes('PUT http://minio:9000/tenant-bucket')
            )
        ).toBe(true)
        expect(calls.some((call) => call.includes('cors'))).toBe(true)
        expect(calls.some((call) => call.includes('lifecycle'))).toBe(true)
    })

    it('marks the row failed when the backend refuses the bucket', async () => {
        const { state, repository } = createRepository()
        const service = StorageBucketService.live
        const error = await run(service.create({ name: 'tenant-bucket' }), {
            repository,
            config: CONFIG,
            fetch: recordingFetch(() =>
                response(403, '<Error><Code>AccessDenied</Code></Error>')
            ).fetch,
        }).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeConflict)
        const row = state.rows.get(BUCKET_ID)
        expect(row?.status).toBe('failed')
        expect(row?.lastError).toContain('AccessDenied')
        expect(row?.lastError).not.toContain('ROOTSECRET')
    })

    it('refuses an external S3 bucket without operator-managed credentials', async () => {
        const { state, repository } = createRepository()
        const service = StorageBucketService.live
        const external: ObjectStorageConfig = {
            ...CONFIG,
            backend: 'external-s3',
        }
        const error = await run(service.create({ name: 'tenant-bucket' }), {
            repository,
            config: external,
            fetch: recordingFetch(() => response(200)).fetch,
        }).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(ObjectStorageUnavailable)
        expect(state.rows.get(BUCKET_ID)?.status).toBe('failed')
    })
})

describe('StorageBucketService deployment lookup', () => {
    it('fails closed for an unscoped reference', async () => {
        const { repository } = createRepository()
        const service = StorageBucketService.live
        await expect(
            run(
                service.resolveForDeployment({
                    reference: '  ',
                    serviceId: 'svc',
                }),
                {
                    repository,
                    config: CONFIG,
                    fetch: recordingFetch(() => response(200)).fetch,
                }
            )
        ).rejects.toBeInstanceOf(RuntimeInvalid)
    })

    it('fails for an absent bucket, a not-ready bucket and a foreign project', async () => {
        const missing = createRepository()
        const service = StorageBucketService.live
        await expect(
            run(
                service.resolveForDeployment({
                    reference: 'unknown',
                    serviceId: 'svc',
                }),
                {
                    repository: missing.repository,
                    config: CONFIG,
                    fetch: recordingFetch(() => response(200)).fetch,
                }
            )
        ).rejects.toBeInstanceOf(RuntimeInvalid)

        const provisioning = createRepository({
            seed: [readyRow({ status: 'provisioning' })],
        })
        await expect(
            run(
                service.resolveForDeployment({
                    reference: 'tenant-bucket',
                    serviceId: 'svc',
                }),
                {
                    repository: provisioning.repository,
                    config: CONFIG,
                    fetch: recordingFetch(() => response(200)).fetch,
                }
            )
        ).rejects.toBeInstanceOf(RuntimeInvalid)

        const foreign = createRepository({
            seed: [readyRow({ projectId: OTHER_PROJECT_ID })],
        })
        await expect(
            run(
                service.resolveForDeployment({
                    reference: BUCKET_ID,
                    serviceId: 'svc',
                }),
                {
                    repository: foreign.repository,
                    config: CONFIG,
                    fetch: recordingFetch(() => response(200)).fetch,
                }
            )
        ).rejects.toBeInstanceOf(RuntimeInvalid)
    })

    it('resolves a ready project bucket to object-store delivery', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const target = await run(
            service.resolveForDeployment({
                reference: 'tenant-bucket',
                serviceId: 'svc',
            }),
            {
                repository,
                config: CONFIG,
                fetch: recordingFetch(() => response(200)).fetch,
            }
        )
        expect(target).toEqual({
            bucketId: BUCKET_ID,
            name: 'tenant-bucket',
            bucketName: 'tenant-bucket',
            endpoint: 'https://objects.example.com',
            region: 'us-east-1',
            prefix: 'app',
            forcePathStyle: true,
            accessKeyId: 'ACCESSKEY',
        })
    })

    it('allows a platform bucket for any project', async () => {
        const { repository } = createRepository({
            seed: [readyRow({ projectId: null })],
        })
        const service = StorageBucketService.live
        await expect(
            run(
                service.resolveForDeployment({
                    reference: 'tenant-bucket',
                    serviceId: 'svc',
                }),
                {
                    repository,
                    config: CONFIG,
                    fetch: recordingFetch(() => response(200)).fetch,
                }
            )
        ).resolves.toMatchObject({ bucketId: BUCKET_ID })
    })
})

describe('StorageBucketService operations', () => {
    it('presigns a GET URL without returning the secret', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const signed = await run(
            service.presignGet(BUCKET_ID, {
                key: 'reports/a.csv',
                expiresSeconds: 60,
            }),
            {
                repository,
                config: CONFIG,
                fetch: recordingFetch(() => response(200)).fetch,
            }
        )
        expect(signed.url).toContain('X-Amz-Signature=')
        expect(signed.url).toContain('/tenant-bucket/app/reports/a.csv')
        expect(signed.url).not.toContain('BUCKETSECRET')
    })

    it('refuses to delete a bucket while it is provisioning', async () => {
        const { repository } = createRepository({
            seed: [readyRow({ status: 'provisioning' })],
        })
        const service = StorageBucketService.live
        await expect(
            run(service.remove(BUCKET_ID, { force: false }), {
                repository,
                config: CONFIG,
                fetch: recordingFetch(() => response(200)).fetch,
            })
        ).rejects.toBeInstanceOf(RuntimeConflict)
    })

    it('marks the row degraded when the health probe cannot reach the backend', async () => {
        const { state, repository } = createRepository({
            seed: [readyRow()],
        })
        const service = StorageBucketService.live
        const health = await run(service.health(BUCKET_ID), {
            repository,
            config: CONFIG,
            fetch: recordingFetch(() =>
                response(503, '<Error><Code>SlowDown</Code></Error>')
            ).fetch,
        })
        expect(health.healthy).toBe(false)
        expect(health.status).toBe('degraded')
        expect(health.reason).toContain('SlowDown')
        expect(state.rows.get(BUCKET_ID)?.status).toBe('degraded')
    })
})
