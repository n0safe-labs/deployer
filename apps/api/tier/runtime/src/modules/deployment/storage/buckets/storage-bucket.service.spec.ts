import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import type { S3Fetch, S3FetchResponse } from '@deployer/capabilities'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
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
    StorageBucketMeasureRunRecord,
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
    measureRuns: StorageBucketMeasureRunRecord[]
    measureState: { owner: string | null; expiresAt: Date | null }
    runSeq: number
    leaseRenewals: number
    leaseExpiryHistory: Date[]
    usageSamples: Map<
        string,
        Array<{
            measuredAt: Date
            sizeBytes: number
            objectCount: number
            truncated: boolean
        }>
    >
}

function createRepository(
    options: {
        readonly projectId?: string | null
        readonly seed?: StorageBucketCredentialRecord[]
        readonly measureState?: {
            readonly owner: string | null
            readonly expiresAt: Date | null
        }
        readonly measureRuns?: StorageBucketMeasureRunRecord[]
        readonly backendOwner?: StorageBucketCredentialRecord | null
        readonly loseLeaseAtRenewal?: number
        readonly defectOnCandidates?: boolean
    } = {}
) {
    const state: FakeState = {
        rows: new Map((options.seed ?? []).map((row) => [row.id, row])),
        inserts: 0,
        updates: [],
        measureRuns: [...(options.measureRuns ?? [])],
        measureState: options.measureState ?? {
            owner: null,
            expiresAt: null,
        },
        runSeq: 0,
        leaseRenewals: 0,
        leaseExpiryHistory: [],
        usageSamples: new Map(),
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
                    lastMeasureTruncated: false,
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
                    (options.backendOwner !== undefined
                        ? options.backendOwner
                        : ([...state.rows.values()].find(
                              (row) =>
                                  row.endpoint === endpoint &&
                                  row.bucketName === bucketName
                          ) ?? null)) ?? null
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
                    lastMeasureTruncated: usage.truncated,
                }
                state.rows.set(id, next)
                const samples = state.usageSamples.get(id) ?? []
                samples.push({
                    measuredAt: usage.measuredAt,
                    sizeBytes: usage.sizeBytes,
                    objectCount: usage.objectCount,
                    truncated: usage.truncated,
                })
                state.usageSamples.set(id, samples)
                return next
            }),
        listUsageSamples: (bucketId, limit) =>
            Effect.succeed(
                [...(state.usageSamples.get(bucketId) ?? [])]
                    .sort(
                        (a, b) =>
                            b.measuredAt.getTime() - a.measuredAt.getTime()
                    )
                    .slice(0, limit)
            ),
        measurementCandidates: (limit) =>
            Effect.sync(() => {
                if (options.defectOnCandidates === true) {
                    throw new Error('candidate read exploded')
                }
                const rows = [...state.rows.values()]
                    .filter(
                        (row) =>
                            row.status === 'ready' || row.status === 'degraded'
                    )
                    .sort((a, b) => {
                        if (
                            a.lastMeasuredAt === null &&
                            b.lastMeasuredAt !== null
                        )
                            return -1
                        if (
                            a.lastMeasuredAt !== null &&
                            b.lastMeasuredAt === null
                        )
                            return 1
                        if (
                            a.lastMeasuredAt !== null &&
                            b.lastMeasuredAt !== null
                        ) {
                            const byMeasured =
                                a.lastMeasuredAt.getTime() -
                                b.lastMeasuredAt.getTime()
                            if (byMeasured !== 0) return byMeasured
                        }
                        const byCreated =
                            a.createdAt.getTime() - b.createdAt.getTime()
                        if (byCreated !== 0) return byCreated
                        return a.id.localeCompare(b.id)
                    })
                return rows.slice(0, limit)
            }),
        remove: (id) => Effect.sync(() => state.rows.delete(id)),
        claimMeasureLease: (owner, now, leaseMs) =>
            Effect.sync(() => {
                if (
                    state.measureState.owner !== null &&
                    state.measureState.expiresAt !== null &&
                    state.measureState.expiresAt.getTime() > now.getTime()
                ) {
                    return {
                        acquired: false as const,
                        owner: state.measureState.owner,
                        expiresAt: state.measureState.expiresAt,
                    }
                }
                const expiresAt = new Date(now.getTime() + leaseMs)
                state.measureState = { owner, expiresAt }
                return { acquired: true as const, expiresAt }
            }),
        renewMeasureLease: (owner, now, leaseMs) =>
            Effect.sync(() => {
                state.leaseRenewals += 1
                if (
                    options.loseLeaseAtRenewal !== undefined &&
                    state.leaseRenewals >= options.loseLeaseAtRenewal
                ) {
                    state.measureState = {
                        owner: 'other-owner',
                        expiresAt: new Date(now.getTime() + leaseMs),
                    }
                    return null
                }
                if (
                    state.measureState.owner !== owner ||
                    state.measureState.expiresAt === null ||
                    state.measureState.expiresAt.getTime() <= now.getTime()
                ) {
                    return null
                }
                const expiresAt = new Date(now.getTime() + leaseMs)
                state.measureState = { owner, expiresAt }
                state.leaseExpiryHistory.push(expiresAt)
                return expiresAt
            }),
        releaseMeasureLease: (owner) =>
            Effect.sync(() => {
                if (state.measureState.owner !== owner) return false
                state.measureState = { owner: null, expiresAt: null }
                return true
            }),
        getMeasureState: () => Effect.succeed(state.measureState),
        createMeasureRun: (input) =>
            Effect.sync(() => {
                state.runSeq += 1
                const row: StorageBucketMeasureRunRecord = {
                    id: `44444444-4444-4444-8444-${String(state.runSeq).padStart(12, '0')}`,
                    trigger: input.trigger,
                    status: 'running',
                    measured: 0,
                    failed: [],
                    truncated: false,
                    error: null,
                    actorId: input.actorId,
                    startedAt: input.startedAt,
                    finishedAt: null,
                }
                state.measureRuns.push(row)
                return row
            }),
        finishMeasureRun: (id, input) =>
            Effect.gen(function* () {
                const current = state.measureRuns.find((run) => run.id === id)
                if (current === undefined) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Storage measurement run "${id}" was not found`,
                        })
                    )
                }
                const next: StorageBucketMeasureRunRecord = {
                    ...current,
                    status: input.status,
                    measured: input.measured,
                    failed: [...input.failed],
                    truncated: input.truncated,
                    error: input.error,
                    finishedAt: input.finishedAt,
                }
                state.measureRuns = state.measureRuns.map((run) =>
                    run.id === id ? next : run
                )
                return next
            }),
        listMeasureRuns: (limit) =>
            Effect.succeed(
                [...state.measureRuns]
                    .sort(
                        (a, b) => b.startedAt.getTime() - a.startedAt.getTime()
                    )
                    .slice(0, limit)
            ),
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
        lastMeasureTruncated: false,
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
        readonly now?: () => Date
    }
): Promise<A> {
    // The fake repository's methods carry the real tag's RuntimeDb requirement in
    // their types even though the fake never touches a database; the context
    // below provides every collaborator the service actually yields.
    return runPromiseUnwrapped(
        effect.pipe(
            Effect.provideService(StorageBucketRepository, deps.repository),
            Effect.provideService(ObjectStorageConfigPort, deps.config),
            Effect.provideService(BucketS3Transport, {
                fetch: deps.fetch,
                now: deps.now ?? (() => NOW),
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

    it('refuses a backend 409 even when the lookup returns the just-inserted row or no owner', async () => {
        const conflictFetch = recordingFetch(() =>
            response(409, '<Error><Code>BucketAlreadyOwnedByYou</Code></Error>')
        ).fetch
        const service = StorageBucketService.live

        const current = createRepository()
        const currentError = await run(
            service.create({ name: 'tenant-bucket' }),
            {
                repository: current.repository,
                config: CONFIG,
                fetch: conflictFetch,
            }
        ).catch((cause: unknown) => cause)
        expect(currentError).toBeInstanceOf(RuntimeConflict)
        expect((currentError as Error).message).toContain('refusing to adopt')
        expect(current.state.rows.get(BUCKET_ID)?.status).toBe('failed')
        expect(current.state.rows.get(BUCKET_ID)?.sealedSecret).toBe('')

        const unknown = createRepository({ backendOwner: null })
        const unknownError = await run(
            service.create({ name: 'tenant-bucket' }),
            {
                repository: unknown.repository,
                config: CONFIG,
                fetch: conflictFetch,
            }
        ).catch((cause: unknown) => cause)
        expect(unknownError).toBeInstanceOf(RuntimeConflict)
        expect((unknownError as Error).message).toContain('refusing to adopt')
        expect(unknown.state.rows.get(BUCKET_ID)?.status).toBe('failed')
        expect(unknown.state.inserts).toBe(1)
    })

    it('refuses a backend 409 owned by another managed bucket', async () => {
        const other = readyRow({
            id: '77777777-7777-4777-8777-777777777777',
            name: 'other-bucket',
            bucketName: 'tenant-bucket',
        })
        const { state, repository } = createRepository({ backendOwner: other })
        const service = StorageBucketService.live
        const error = await run(service.create({ name: 'tenant-bucket' }), {
            repository,
            config: CONFIG,
            fetch: recordingFetch(() =>
                response(409, '<Error><Code>BucketAlreadyExists</Code></Error>')
            ).fetch,
        }).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeConflict)
        expect((error as Error).message).toContain(
            'owned by another managed bucket'
        )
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

function objectResponse(
    status: number,
    options: {
        readonly body?: string
        readonly bytes?: Uint8Array
        readonly headers?: Record<string, string>
    } = {}
): S3FetchResponse {
    const headers = new Map(
        Object.entries(options.headers ?? {}).map(([name, value]) => [
            name.toLowerCase(),
            value,
        ])
    )
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
        text: () => Promise.resolve(options.body ?? ''),
        arrayBuffer: () =>
            Promise.resolve(
                (options.bytes ?? new TextEncoder().encode(options.body ?? ''))
                    .buffer as ArrayBuffer
            ),
    }
}

function methodFetch(
    handler: (input: {
        readonly method: string
        readonly url: string
        readonly headers: Record<string, string>
        readonly body?: Uint8Array
    }) => S3FetchResponse
) {
    const calls: {
        readonly method: string
        readonly url: string
        readonly headers: Record<string, string>
        readonly body?: Uint8Array
    }[] = []
    const fetch: S3Fetch = (url, init) => {
        const call = {
            method: init.method,
            url,
            headers: init.headers,
            body: init.body,
        }
        calls.push(call)
        return Promise.resolve(handler(call))
    }
    return { fetch, calls }
}

const LIST_EMPTY =
    '<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>'

describe('StorageBucketService object browser', () => {
    it('lists one paginated page relative to the bucket prefix', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const recording = methodFetch(() =>
            objectResponse(200, {
                body:
                    '<ListBucketResult><IsTruncated>true</IsTruncated>' +
                    '<NextContinuationToken>next&amp;tok</NextContinuationToken>' +
                    '<Contents><Key>app/reports/a.csv</Key><Size>12</Size><ETag>&quot;e1&quot;</ETag></Contents>' +
                    '<CommonPrefixes><Prefix>app/reports/2026/</Prefix></CommonPrefixes>' +
                    '</ListBucketResult>',
            })
        )
        const page = await run(
            service.objectsList(BUCKET_ID, {
                prefix: 'reports',
                delimiter: '/',
                continuationToken: 'prev',
                limit: 25,
            }),
            {
                repository,
                config: CONFIG,
                fetch: recording.fetch,
            }
        )
        expect(page).toMatchObject({
            bucketId: BUCKET_ID,
            prefix: 'reports',
            delimiter: '/',
            objects: [{ key: 'reports/a.csv', sizeBytes: 12, etag: 'e1' }],
            commonPrefixes: ['reports/2026/'],
            nextContinuationToken: 'next&tok',
            isTruncated: true,
        })
        const url = new URL(recording.calls[0]?.url ?? '')
        expect(url.searchParams.get('prefix')).toBe('app/reports')
        expect(url.searchParams.get('delimiter')).toBe('/')
        expect(url.searchParams.get('max-keys')).toBe('25')
        expect(url.searchParams.get('continuation-token')).toBe('prev')
    })

    it('refuses a provider list failure instead of returning an empty bucket', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const error = await run(service.objectsList(BUCKET_ID, { limit: 10 }), {
            repository,
            config: CONFIG,
            fetch: methodFetch(() =>
                objectResponse(503, {
                    body: '<Error><Code>SlowDown</Code><Message>retry</Message></Error>',
                })
            ).fetch,
        }).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeConflict)
        expect((error as Error).message).toContain('Could not list objects')
        expect((error as Error).message).not.toContain('BUCKETSECRET')
    })

    it('refuses object operations with a typed dependency refusal when storage is not configured', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const listError = await run(
            service.objectsList(BUCKET_ID, { limit: 10 }),
            {
                repository,
                config: UNAVAILABLE,
                fetch: methodFetch(() => objectResponse(200)).fetch,
            }
        ).catch((cause: unknown) => cause)
        expect(listError).toBeInstanceOf(ObjectStorageUnavailable)
        expect((listError as Error).message).toContain('dependency')
        expect((listError as Error).message).toContain('manual path')

        const presignError = await run(
            service.objectsPresignGet(BUCKET_ID, {
                key: 'a.txt',
                expiresSeconds: 60,
            }),
            {
                repository,
                config: UNAVAILABLE,
                fetch: methodFetch(() => objectResponse(200)).fetch,
            }
        ).catch((cause: unknown) => cause)
        expect(presignError).toBeInstanceOf(ObjectStorageUnavailable)
    })

    it('refuses an unreadable bucket credential with a typed validation error', async () => {
        const { repository } = createRepository({
            seed: [readyRow({ sealedSecret: '{not-json' })],
        })
        const service = StorageBucketService.live
        const error = await run(
            service.objectsStat(BUCKET_ID, { key: 'a.txt' }),
            {
                repository,
                config: CONFIG,
                fetch: methodFetch(() => objectResponse(200)).fetch,
            }
        ).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as Error).message).toContain('credential is unreadable')
    })

    it('stats, downloads and uploads an object within the bounds', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const fetch = methodFetch((call) => {
            if (call.method === 'HEAD') {
                return objectResponse(200, {
                    headers: {
                        'content-length': '5',
                        etag: '"abc"',
                        'content-type': 'text/plain',
                        'x-amz-meta-sha256': 'deadbeef',
                    },
                })
            }
            if (call.method === 'GET') {
                return objectResponse(200, {
                    bytes: new TextEncoder().encode('hello'),
                    headers: {
                        etag: '"abc"',
                        'content-type': 'text/plain',
                    },
                })
            }
            if (call.method === 'PUT') {
                return objectResponse(200, {
                    headers: { etag: '"newetag"' },
                })
            }
            return objectResponse(204)
        })
        const stat = await run(
            service.objectsStat(BUCKET_ID, { key: 'hello.txt' }),
            { repository, config: CONFIG, fetch: fetch.fetch }
        )
        expect(stat).toMatchObject({
            bucketId: BUCKET_ID,
            key: 'hello.txt',
            sizeBytes: 5,
            etag: 'abc',
            sha256: 'deadbeef',
            contentType: 'text/plain',
        })

        const downloaded = await run(
            service.objectsDownload(BUCKET_ID, { key: 'hello.txt' }),
            { repository, config: CONFIG, fetch: fetch.fetch }
        )
        expect(downloaded.sizeBytes).toBe(5)
        expect(Buffer.from(downloaded.bodyBase64, 'base64').toString()).toBe(
            'hello'
        )

        const uploaded = await run(
            service.objectsUpload(BUCKET_ID, {
                key: 'hello.txt',
                bodyBase64: Buffer.from('world').toString('base64'),
                contentType: 'text/plain',
            }),
            { repository, config: CONFIG, fetch: fetch.fetch }
        )
        expect(uploaded).toMatchObject({
            bucketId: BUCKET_ID,
            key: 'hello.txt',
            sizeBytes: 5,
            etag: 'newetag',
        })
    })

    it('guards delete with confirmation, existence and expected ETag', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const recording = methodFetch((call) => {
            if (call.method === 'HEAD') {
                return objectResponse(200, {
                    headers: { etag: '"live-etag"', 'content-length': '1' },
                })
            }
            return objectResponse(204)
        })
        const unconfirmed = await run(
            service.objectsDelete(BUCKET_ID, {
                key: 'a.txt',
                confirm: false as unknown as true,
            }),
            { repository, config: CONFIG, fetch: recording.fetch }
        ).catch((cause: unknown) => cause)
        expect(unconfirmed).toBeInstanceOf(RuntimeInvalid)
        expect(recording.calls).toHaveLength(0)

        const mismatch = await run(
            service.objectsDelete(BUCKET_ID, {
                key: 'a.txt',
                confirm: true,
                expectedEtag: 'old-etag',
            }),
            { repository, config: CONFIG, fetch: recording.fetch }
        ).catch((cause: unknown) => cause)
        expect(mismatch).toBeInstanceOf(RuntimeConflict)
        expect((mismatch as Error).message).toContain('ETag')

        const missing = await run(
            service.objectsDelete(BUCKET_ID, {
                key: 'a.txt',
                confirm: true,
                expectedEtag: 'live-etag',
            }),
            {
                repository,
                config: CONFIG,
                fetch: methodFetch((call) =>
                    call.method === 'HEAD'
                        ? objectResponse(404)
                        : objectResponse(204)
                ).fetch,
            }
        ).catch((cause: unknown) => cause)
        expect(missing).toBeInstanceOf(RuntimeNotFound)

        const deleted = await run(
            service.objectsDelete(BUCKET_ID, {
                key: 'a.txt',
                confirm: true,
                expectedEtag: 'live-etag',
            }),
            { repository, config: CONFIG, fetch: recording.fetch }
        )
        expect(deleted).toEqual({ success: true, key: 'a.txt' })
        expect(recording.calls.some((call) => call.method === 'DELETE')).toBe(
            true
        )
    })

    it('bounds upload base64 and rejects malformed input', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const recording = methodFetch(() => objectResponse(200))
        const error = await run(
            service.objectsUpload(BUCKET_ID, {
                key: 'a.txt',
                bodyBase64: 'not base64 !!!',
            }),
            { repository, config: CONFIG, fetch: recording.fetch }
        ).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(recording.calls).toHaveLength(0)
    })
})

describe('StorageBucketService measure-all lease and ledger', () => {
    it('refuses a second sweep while a live lease is held', async () => {
        const { state, repository } = createRepository({
            seed: [readyRow()],
            measureState: {
                owner: 'live-owner',
                expiresAt: new Date(NOW.getTime() + 60_000),
            },
        })
        const service = StorageBucketService.live
        const error = await run(service.measureAll(), {
            repository,
            config: CONFIG,
            fetch: methodFetch(() => objectResponse(200, { body: LIST_EMPTY }))
                .fetch,
        }).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeConflict)
        expect((error as Error).message).toContain('measure_in_progress')
        expect(state.measureRuns).toHaveLength(0)
        expect(state.measureState.owner).toBe('live-owner')
    })

    it('takes over a stale lease, persists a succeeded run and releases the lease', async () => {
        const { state, repository } = createRepository({
            seed: [readyRow()],
            measureState: {
                owner: 'stale-owner',
                expiresAt: new Date(NOW.getTime() - 1),
            },
        })
        const service = StorageBucketService.live
        const result = await run(service.measureAll(), {
            repository,
            config: CONFIG,
            fetch: methodFetch(() => objectResponse(200, { body: LIST_EMPTY }))
                .fetch,
        })
        expect(result).toMatchObject({
            status: 'succeeded',
            measured: 1,
            failed: [],
            truncated: false,
        })
        expect(result.runId).toMatch(/^44444444-/)
        expect(state.measureState).toEqual({ owner: null, expiresAt: null })
        expect(state.measureRuns).toHaveLength(1)
        expect(state.measureRuns[0]).toMatchObject({
            status: 'succeeded',
            measured: 1,
            failed: [],
            truncated: false,
            error: null,
        })
        expect(state.measureRuns[0]?.finishedAt).not.toBeNull()
    })

    it('persists partial failure per bucket and returns an honest partial outcome', async () => {
        const badId = '55555555-5555-4555-8555-555555555555'
        const { state, repository } = createRepository({
            seed: [
                readyRow(),
                readyRow({
                    id: badId,
                    name: 'bad-bucket',
                    bucketName: 'bad-bucket',
                }),
            ],
        })
        const service = StorageBucketService.live
        const result = await run(service.measureAll(), {
            repository,
            config: CONFIG,
            fetch: methodFetch((call) =>
                call.url.includes('/bad-bucket?')
                    ? objectResponse(503, {
                          body: '<Error><Code>SlowDown</Code></Error>',
                      })
                    : objectResponse(200, { body: LIST_EMPTY })
            ).fetch,
        })
        expect(result).toMatchObject({
            status: 'partial',
            measured: 1,
            truncated: false,
        })
        expect(result.failed).toHaveLength(1)
        expect(result.failed[0]).toMatchObject({ bucketId: badId })
        expect(result.failed[0]?.reason).toContain('SlowDown')
        expect(result.failed[0]?.reason).not.toContain('BUCKETSECRET')
        expect(state.measureRuns[0]).toMatchObject({
            status: 'partial',
            measured: 1,
            truncated: false,
        })
        expect(state.measureRuns[0]?.failed).toHaveLength(1)
        expect(state.measureRuns[0]?.error).toContain('failed')
        expect(state.measureState).toEqual({ owner: null, expiresAt: null })
    })

    it('marks the run failed when every bucket fails', async () => {
        const { state, repository } = createRepository({
            seed: [readyRow()],
        })
        const service = StorageBucketService.live
        const result = await run(service.measureAll(), {
            repository,
            config: CONFIG,
            fetch: methodFetch(() =>
                objectResponse(503, {
                    body: '<Error><Code>SlowDown</Code></Error>',
                })
            ).fetch,
        })
        expect(result).toMatchObject({
            status: 'failed',
            measured: 0,
            truncated: false,
        })
        expect(state.measureRuns[0]?.status).toBe('failed')
    })

    it('reads recent runs with the live lease state', async () => {
        const runRow: StorageBucketMeasureRunRecord = {
            id: '66666666-6666-4666-8666-666666666666',
            trigger: 'manual',
            status: 'partial',
            measured: 2,
            failed: [{ bucketId: BUCKET_ID, reason: 'S3 GET failed' }],
            truncated: false,
            error: '1 of 3 bucket(s) failed',
            actorId: 'actor-1',
            startedAt: NOW,
            finishedAt: NOW,
        }
        const { repository } = createRepository({
            measureRuns: [runRow],
            measureState: {
                owner: 'current-owner',
                expiresAt: new Date(NOW.getTime() + 30_000),
            },
        })
        const service = StorageBucketService.live
        const view = await run(service.measureRuns(10), {
            repository,
            config: CONFIG,
            fetch: methodFetch(() => objectResponse(200)).fetch,
        })
        expect(view.data).toHaveLength(1)
        expect(view.data[0]).toMatchObject({
            id: runRow.id,
            status: 'partial',
            measured: 2,
            failed: runRow.failed,
            startedAt: NOW.toISOString(),
            finishedAt: NOW.toISOString(),
        })
        expect(view.lease).toEqual({
            owner: 'current-owner',
            expiresAt: new Date(NOW.getTime() + 30_000).toISOString(),
        })
    })
})

describe('StorageBucketService usage honesty', () => {
    it('returns measuredAt null and never-measured totals without a fallback timestamp', async () => {
        const { repository } = createRepository({
            seed: [
                readyRow({
                    lastMeasuredAt: null,
                    lastMeasureTruncated: false,
                    updatedAt: NOW,
                }),
            ],
        })
        const service = StorageBucketService.live
        const usage = await run(service.usage(BUCKET_ID, 10), {
            repository,
            config: CONFIG,
            fetch: methodFetch(() => objectResponse(200)).fetch,
        })
        expect(usage.measuredAt).toBeNull()
        expect(usage.truncated).toBe(false)
        expect(usage.samples).toEqual([])
    })

    it('returns persisted truncation and sample flags from the last real measurement', async () => {
        const { state, repository } = createRepository({
            seed: [
                readyRow({
                    lastMeasureTruncated: true,
                    sizeBytes: 100_000,
                    objectCount: 100_000,
                }),
            ],
        })
        state.usageSamples.set(BUCKET_ID, [
            {
                measuredAt: NOW,
                sizeBytes: 100_000,
                objectCount: 100_000,
                truncated: true,
            },
        ])
        const service = StorageBucketService.live
        const usage = await run(service.usage(BUCKET_ID, 10), {
            repository,
            config: CONFIG,
            fetch: methodFetch(() => objectResponse(200)).fetch,
        })
        expect(usage.measuredAt).toBe(NOW.toISOString())
        expect(usage.truncated).toBe(true)
        expect(usage.samples[0]).toEqual({
            measuredAt: NOW.toISOString(),
            sizeBytes: 100_000,
            objectCount: 100_000,
            truncated: true,
        })
    })

    it('persists the truncated flag from a real measure call', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const measured = await run(service.measure(BUCKET_ID), {
            repository,
            config: CONFIG,
            fetch: methodFetch(() => objectResponse(200, { body: LIST_EMPTY }))
                .fetch,
        })
        expect(measured.truncated).toBe(false)
        const usage = await run(service.usage(BUCKET_ID, 10), {
            repository,
            config: CONFIG,
            fetch: methodFetch(() => objectResponse(200)).fetch,
        })
        expect(usage.measuredAt).toBe(NOW.toISOString())
        expect(usage.truncated).toBe(false)
        expect(usage.samples[0]?.truncated).toBe(false)
    })
})

describe('StorageBucketService measure guards and lease hardening', () => {
    it('refuses measure with typed dependency and credential errors instead of throwing defects', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const unavailable = await run(service.measure(BUCKET_ID), {
            repository,
            config: UNAVAILABLE,
            fetch: methodFetch(() => objectResponse(200)).fetch,
        }).catch((cause: unknown) => cause)
        expect(unavailable).toBeInstanceOf(ObjectStorageUnavailable)
        expect((unavailable as Error).message).toContain('dependency')
        expect((unavailable as Error).message).toContain('manual path')

        const unreadable = createRepository({
            seed: [readyRow({ sealedSecret: '{broken' })],
        })
        const invalid = await run(service.measure(BUCKET_ID), {
            repository: unreadable.repository,
            config: CONFIG,
            fetch: methodFetch(() => objectResponse(200)).fetch,
        }).catch((cause: unknown) => cause)
        expect(invalid).toBeInstanceOf(RuntimeInvalid)
        expect((invalid as Error).message).toContain('credential is unreadable')
    })

    it('records measure-all failures honestly when object storage is not configured', async () => {
        const { state, repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const result = await run(service.measureAll(), {
            repository,
            config: UNAVAILABLE,
            fetch: methodFetch(() => objectResponse(200)).fetch,
        })
        expect(result).toMatchObject({
            status: 'failed',
            measured: 0,
        })
        expect(result.failed).toHaveLength(1)
        expect(result.failed[0]?.reason).toContain('dependency')
        expect(state.measureRuns[0]?.status).toBe('failed')
        expect(state.measureState).toEqual({ owner: null, expiresAt: null })
    })

    it('renews the lease per bucket and aborts honestly when ownership is lost', async () => {
        const secondId = '55555555-5555-4555-8555-555555555555'
        const seed = [
            readyRow(),
            readyRow({
                id: secondId,
                name: 'second-bucket',
                bucketName: 'second-bucket',
            }),
        ]
        let currentTime = new Date(NOW.getTime())
        const renewed = createRepository({ seed })
        const service = StorageBucketService.live
        const result = await run(service.measureAll(), {
            repository: renewed.repository,
            config: CONFIG,
            fetch: methodFetch(() => {
                currentTime = new Date(currentTime.getTime() + 60_000)
                return objectResponse(200, { body: LIST_EMPTY })
            }).fetch,
            now: () => currentTime,
        })
        expect(result.status).toBe('succeeded')
        expect(result.measured).toBe(2)
        expect(renewed.state.leaseRenewals).toBe(2)
        expect(
            renewed.state.leaseExpiryHistory.map((date) => date.getTime())
        ).toEqual([NOW.getTime() + 5 * 60_000, NOW.getTime() + 6 * 60_000])

        const lost = createRepository({ seed, loseLeaseAtRenewal: 2 })
        const fetchState = methodFetch(() =>
            objectResponse(200, { body: LIST_EMPTY })
        )
        const aborted = await run(service.measureAll(), {
            repository: lost.repository,
            config: CONFIG,
            fetch: fetchState.fetch,
        })
        expect(aborted).toMatchObject({
            status: 'partial',
            measured: 1,
            truncated: false,
        })
        expect(aborted.failed).toEqual([])
        expect(lost.state.leaseRenewals).toBe(2)
        expect(fetchState.calls).toHaveLength(1)
        expect(lost.state.measureRuns[0]?.status).toBe('partial')
        expect(lost.state.measureRuns[0]?.error).toContain('measure_lease_lost')
        expect(lost.state.measureState.owner).toBe('other-owner')
    })

    it('finalizes a failed run and releases the lease when the sweep hits a defect', async () => {
        const { state, repository } = createRepository({
            seed: [readyRow()],
            defectOnCandidates: true,
        })
        const service = StorageBucketService.live
        const error = await run(service.measureAll(), {
            repository,
            config: CONFIG,
            fetch: methodFetch(() => objectResponse(200)).fetch,
        }).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(Error)
        expect(state.measureRuns).toHaveLength(1)
        expect(state.measureRuns[0]?.status).toBe('failed')
        expect(state.measureRuns[0]?.finishedAt).not.toBeNull()
        expect(state.measureRuns[0]?.error).toContain('measure_sweep_failed')
        expect(state.measureState).toEqual({ owner: null, expiresAt: null })
    })

    it('rotates unmeasured and oldest buckets rather than sweeping the most recently updated 200', async () => {
        const rows = Array.from({ length: 201 }, (_, index) => {
            const suffix = String(index).padStart(12, '0')
            const name = `bucket-${String(index).padStart(3, '0')}`
            return readyRow({
                id: `00000000-0000-4000-8000-${suffix}`,
                name,
                bucketName: name,
                lastMeasuredAt: index === 0 ? null : NOW,
                lastMeasureTruncated: false,
            })
        })
        const { repository } = createRepository({ seed: rows })
        const recording = methodFetch(() =>
            objectResponse(200, { body: LIST_EMPTY })
        )
        const service = StorageBucketService.live
        const result = await run(service.measureAll(), {
            repository,
            config: CONFIG,
            fetch: recording.fetch,
        })
        expect(result).toMatchObject({ measured: 200, truncated: true })
        expect(recording.calls).toHaveLength(200)
        expect(
            recording.calls.some((call) => call.url.includes('/bucket-000?'))
        ).toBe(true)
        expect(
            recording.calls.some((call) => call.url.includes('/bucket-200?'))
        ).toBe(false)
    })
})

describe('StorageBucketService object guards and conditional delete', () => {
    it('requires a ready bucket for object download, upload and presign', async () => {
        const { repository } = createRepository({
            seed: [readyRow({ status: 'degraded' })],
        })
        const service = StorageBucketService.live
        const fetch = methodFetch(() => objectResponse(200)).fetch
        const download = await run(
            service.objectsDownload(BUCKET_ID, { key: 'a.txt' }),
            { repository, config: CONFIG, fetch }
        ).catch((cause: unknown) => cause)
        expect(download).toBeInstanceOf(RuntimeInvalid)
        const upload = await run(
            service.objectsUpload(BUCKET_ID, {
                key: 'a.txt',
                bodyBase64: 'aGVsbG8=',
            }),
            { repository, config: CONFIG, fetch }
        ).catch((cause: unknown) => cause)
        expect(upload).toBeInstanceOf(RuntimeInvalid)
        const presign = await run(
            service.objectsPresignGet(BUCKET_ID, {
                key: 'a.txt',
                expiresSeconds: 60,
            }),
            { repository, config: CONFIG, fetch }
        ).catch((cause: unknown) => cause)
        expect(presign).toBeInstanceOf(RuntimeInvalid)
    })

    it('sends If-Match on guarded delete and maps a 412 precondition to conflict', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const recording = methodFetch((call) => {
            if (call.method === 'HEAD') {
                return objectResponse(200, {
                    headers: { etag: '"live-etag"', 'content-length': '1' },
                })
            }
            if (
                call.method === 'DELETE' &&
                call.headers['if-match'] === 'live-etag'
            ) {
                return objectResponse(204)
            }
            return objectResponse(412, {
                body: '<Error><Code>PreconditionFailed</Code></Error>',
            })
        })
        const deleted = await run(
            service.objectsDelete(BUCKET_ID, {
                key: 'a.txt',
                confirm: true,
                expectedEtag: 'live-etag',
            }),
            { repository, config: CONFIG, fetch: recording.fetch }
        )
        expect(deleted).toEqual({ success: true, key: 'a.txt' })
        expect(
            recording.calls.find((call) => call.method === 'DELETE')?.headers[
                'if-match'
            ]
        ).toBe('live-etag')

        const conflict = await run(
            service.objectsDelete(BUCKET_ID, {
                key: 'a.txt',
                confirm: true,
                expectedEtag: 'live-etag',
            }),
            {
                repository,
                config: CONFIG,
                fetch: methodFetch((call) =>
                    call.method === 'HEAD'
                        ? objectResponse(200, {
                              headers: {
                                  etag: '"live-etag"',
                                  'content-length': '1',
                              },
                          })
                        : objectResponse(412)
                ).fetch,
            }
        ).catch((cause: unknown) => cause)
        expect(conflict).toBeInstanceOf(RuntimeConflict)
        expect((conflict as Error).message).toContain('If-Match')
    })

    it('maps an oversized chunked GET body to a typed download-limit refusal', async () => {
        const { repository } = createRepository({ seed: [readyRow()] })
        const service = StorageBucketService.live
        const oversized = new Uint8Array(1024 * 1024 + 1)
        const fetch = methodFetch((call) =>
            call.method === 'HEAD'
                ? objectResponse(200, { headers: { etag: '"e1"' } })
                : objectResponse(200, {
                      bytes: oversized,
                      headers: { etag: '"e1"' },
                  })
        ).fetch
        const error = await run(
            service.objectsDownload(BUCKET_ID, { key: 'large.bin' }),
            { repository, config: CONFIG, fetch }
        ).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as Error).message).toContain('download limit')
    })
})
