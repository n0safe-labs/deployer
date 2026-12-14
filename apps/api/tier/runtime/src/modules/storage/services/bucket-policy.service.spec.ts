import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import type { S3Fetch, S3FetchResponse } from '@deployer/capabilities'
import type { StorageBucketView } from '@deployer/runtime-contracts/modules/storage-buckets'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import { RuntimeConflict } from '../../../core/runtime.errors'
import { ObjectStorageConfigPort } from '../../deployment/storage/buckets/object-storage-config.port'
import { ObjectStorageUnavailable } from '../../deployment/storage/buckets/object-storage-unavailable.error'
import { StorageBucketRepository } from '../../deployment/storage/buckets/storage-bucket.repository'
import {
    StorageBucketService,
    type StorageBucketServiceShape,
} from '../../deployment/storage/buckets/storage-bucket.service'
import {
    BucketPolicyRepository,
    type BucketPolicyAppliedInput,
    type BucketPolicyFailureInput,
    type BucketPolicyRecord,
    type BucketPolicyRemovedInput,
    type BucketPolicyRepositoryShape,
} from '../repositories/bucket-policy.repository'
import { StorageProductTransport } from '../storage-product.ports'

import {
    buildPublicReadPolicy,
    BucketPolicyService,
    normalizePolicyDocument,
    policyUrl,
    type BucketPolicyServiceShape,
} from './bucket-policy.service'

import type { ObjectStorageConfig } from '../../deployment/storage/buckets/object-storage/object-storage.config'

const NOW = new Date('2026-12-13T00:00:00.000Z')
const BUCKET_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'

const BUCKET: StorageBucketView = {
    id: BUCKET_ID,
    projectId: PROJECT_ID,
    name: 'tenant-bucket',
    backend: 'minio',
    endpoint: 'https://objects.example.com',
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
    sizeBytes: 0,
    objectCount: 0,
    lastMeasuredAt: null,
    lastError: null,
    delivery: 'object-store',
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
}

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

type RecordedCall = {
    readonly url: string
    readonly method: string
    readonly headers: Record<string, string>
    readonly body?: Uint8Array
}

function recordingFetch(status: number, body = '') {
    const calls: RecordedCall[] = []
    const fetch: S3Fetch = (url, init) => {
        calls.push({
            url,
            method: init.method,
            headers: init.headers,
            ...(init.body === undefined ? {} : { body: init.body }),
        })
        return Promise.resolve(response(status, body))
    }
    return { fetch, calls }
}

function createRepository() {
    const state = {
        rows: new Map<string, BucketPolicyRecord>(),
        applied: [] as BucketPolicyAppliedInput[],
        failures: [] as BucketPolicyFailureInput[],
        removed: [] as BucketPolicyRemovedInput[],
    }
    const base = {
        visibility: 'private' as const,
        policy: null,
        lastError: null,
        appliedAt: null,
        appliedBy: null,
        createdAt: NOW,
        updatedAt: NOW,
    }
    const repository: BucketPolicyRepositoryShape = {
        findByBucketId: (bucketId) =>
            Effect.succeed(state.rows.get(bucketId) ?? null),
        recordApplied: (input) =>
            Effect.sync(() => {
                state.applied.push(input)
                const current = state.rows.get(input.bucketId)
                const row: BucketPolicyRecord = {
                    ...base,
                    bucketId: input.bucketId,
                    visibility: input.visibility,
                    policy: input.policy,
                    status: 'applied',
                    version: (current?.version ?? 0) + 1,
                    appliedAt: input.appliedAt,
                    appliedBy: input.appliedBy,
                }
                state.rows.set(input.bucketId, row)
                return row
            }),
        recordFailure: (input) =>
            Effect.sync(() => {
                state.failures.push(input)
                const current = state.rows.get(input.bucketId)
                const row: BucketPolicyRecord = {
                    ...base,
                    bucketId: input.bucketId,
                    visibility: input.visibility,
                    policy: input.policy,
                    status: 'failed',
                    version: current?.version ?? 0,
                    lastError: input.lastError,
                }
                state.rows.set(input.bucketId, row)
                return row
            }),
        recordRemoved: (input) =>
            Effect.sync(() => {
                state.removed.push(input)
                const current = state.rows.get(input.bucketId)
                const row: BucketPolicyRecord = {
                    ...base,
                    bucketId: input.bucketId,
                    visibility: 'private',
                    policy: null,
                    status: 'removed',
                    version: (current?.version ?? 0) + 1,
                    appliedAt: input.appliedAt,
                    appliedBy: input.appliedBy,
                }
                state.rows.set(input.bucketId, row)
                return row
            }),
    }
    return { state, repository }
}

function bucketService(
    overrides: Partial<StorageBucketServiceShape> = {}
): StorageBucketServiceShape {
    return {
        findById: () => Effect.succeed(BUCKET),
        ...overrides,
    } as unknown as StorageBucketServiceShape
}

function run<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    deps: {
        readonly repository: BucketPolicyRepositoryShape
        readonly config: ObjectStorageConfig
        readonly fetch: S3Fetch
        readonly buckets?: StorageBucketServiceShape
    }
): Promise<A> {
    return runPromiseUnwrapped(
        effect.pipe(
            Effect.provideService(BucketPolicyRepository, deps.repository),
            Effect.provideService(ObjectStorageConfigPort, deps.config),
            Effect.provideService(StorageProductTransport, {
                fetch: deps.fetch,
                now: () => NOW,
            }),
            Effect.provideService(
                StorageBucketService,
                deps.buckets ?? bucketService()
            ),
            // The bucket service's method types name the tags its real impl
            // yields; the fakes above never use them, but the program's
            // environment still has to name them.
            Effect.provideService(RuntimeDb, {} as never),
            Effect.provideService(RuntimeDatabasePort, {} as never),
            Effect.provideService(StorageBucketRepository, {} as never)
        ) as unknown as Effect.Effect<A, E>
    )
}

const service: BucketPolicyServiceShape = BucketPolicyService.live

describe('BucketPolicyService', () => {
    it('fails closed with the typed unavailable error when object storage is not configured', async () => {
        const { state, repository } = createRepository()
        const { fetch, calls } = recordingFetch(200)
        const error = await run(
            service.put(BUCKET_ID, { visibility: 'public-read' }, 'user-1'),
            { repository, config: UNAVAILABLE, fetch }
        ).catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(ObjectStorageUnavailable)
        expect((error as { kind?: unknown }).kind).toBe('dependency_missing')
        expect(calls).toHaveLength(0)
        expect(state.rows.size).toBe(0)
        expect(state.applied).toHaveLength(0)
        expect(state.failures).toHaveLength(0)
    })

    it('refuses a policy removal with the typed unavailable error when object storage is not configured', async () => {
        const { state, repository } = createRepository()
        const { fetch, calls } = recordingFetch(200)
        const error = await run(service.remove(BUCKET_ID, 'user-1'), {
            repository,
            config: UNAVAILABLE,
            fetch,
        }).catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(ObjectStorageUnavailable)
        expect((error as { kind?: unknown }).kind).toBe('dependency_missing')
        expect(calls).toHaveLength(0)
        expect(state.rows.size).toBe(0)
        expect(state.removed).toHaveLength(0)
        expect(state.failures).toHaveLength(0)
    })

    it('applies a private put without a document as a backend DELETE recorded only after a 2xx', async () => {
        const { state, repository } = createRepository()
        const { fetch, calls } = recordingFetch(204)
        const view = await run(
            service.put(BUCKET_ID, { visibility: 'private' }, 'user-1'),
            { repository, config: CONFIG, fetch }
        )

        expect(calls).toHaveLength(1)
        expect(calls[0]?.method).toBe('DELETE')
        expect(view.status).toBe('applied')
        expect(view.policy).toBeNull()
        expect(state.rows.get(BUCKET_ID)?.policy).toBeNull()
        expect(state.rows.get(BUCKET_ID)?.status).toBe('applied')
    })

    it('signs PUT ?policy and records the policy as applied only after a 2xx', async () => {
        const { state, repository } = createRepository()
        const { fetch, calls } = recordingFetch(200)
        const view = await run(
            service.put(BUCKET_ID, { visibility: 'public-read' }, 'user-1'),
            { repository, config: CONFIG, fetch }
        )

        expect(view.status).toBe('applied')
        expect(view.visibility).toBe('public-read')
        expect(view.appliedBy).toBe('user-1')
        expect(view.version).toBe(1)
        expect(view.policy).toEqual(
            buildPublicReadPolicy('tenant-bucket', 'app')
        )
        expect(calls).toHaveLength(1)
        expect(calls[0]?.method).toBe('PUT')
        expect(calls[0]?.url).toBe('http://minio:9000/tenant-bucket?policy=')
        expect(calls[0]?.headers.authorization).toContain('AWS4-HMAC-SHA256')
        expect(calls[0]?.headers['x-amz-content-sha256']).not.toBe('')
        expect(state.applied).toHaveLength(1)
        expect(state.rows.get(BUCKET_ID)?.status).toBe('applied')
    })

    it('persists a failed apply and fails with the runtime conflict', async () => {
        const { state, repository } = createRepository()
        const { fetch } = recordingFetch(
            403,
            '<Error><Code>AccessDenied</Code></Error>'
        )
        const error = await run(
            service.put(BUCKET_ID, { visibility: 'public-read' }, 'user-1'),
            { repository, config: CONFIG, fetch }
        ).catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(RuntimeConflict)
        expect(String((error as Error).message)).toContain('HTTP 403')
        expect(state.failures).toHaveLength(1)
        expect(state.rows.get(BUCKET_ID)?.status).toBe('failed')
        expect(state.rows.get(BUCKET_ID)?.lastError).toContain('403')
        expect(state.rows.get(BUCKET_ID)?.version).toBe(0)
        expect(state.rows.get(BUCKET_ID)?.appliedAt).toBeNull()
    })

    it('treats a DELETE 404 as already removed and keeps the row as history', async () => {
        const { state, repository } = createRepository()
        const { fetch, calls } = recordingFetch(404, 'NoSuchBucketPolicy')
        const result = await run(service.remove(BUCKET_ID, 'user-1'), {
            repository,
            config: CONFIG,
            fetch,
        })

        expect(result).toEqual({ removed: true })
        expect(calls[0]?.method).toBe('DELETE')
        expect(state.removed).toHaveLength(1)
        expect(state.rows.get(BUCKET_ID)?.status).toBe('removed')
        expect(state.rows.get(BUCKET_ID)?.version).toBe(1)
    })

    it('reads the persisted row for GET and never calls the backend', async () => {
        const { state, repository } = createRepository()
        const { fetch, calls } = recordingFetch(500)
        state.rows.set(BUCKET_ID, {
            bucketId: BUCKET_ID,
            visibility: 'public-read',
            policy: buildPublicReadPolicy('tenant-bucket', null),
            status: 'applied',
            version: 2,
            lastError: null,
            appliedAt: NOW,
            appliedBy: 'user-1',
            createdAt: NOW,
            updatedAt: NOW,
        })
        const result = await run(service.get(BUCKET_ID), {
            repository,
            config: CONFIG,
            fetch,
        })

        expect(calls).toHaveLength(0)
        expect(result.policy?.status).toBe('applied')
        expect(result.policy?.version).toBe(2)
    })

    it('returns the private default when no row was ever written', async () => {
        const { repository } = createRepository()
        const { fetch, calls } = recordingFetch(200)
        const result = await run(service.get(BUCKET_ID), {
            repository,
            config: CONFIG,
            fetch,
        })
        expect(result.policy).toBeNull()
        expect(calls).toHaveLength(0)
    })
})

describe('bucket policy document rules', () => {
    it('addresses the bucket path-style or virtual-host style like the S3 client', () => {
        expect(
            policyUrl(
                new URL('http://minio:9000/base'),
                'tenant-bucket',
                true
            ).toString()
        ).toBe('http://minio:9000/base/tenant-bucket?policy=')
        expect(
            policyUrl(
                new URL('http://minio:9000/base'),
                'tenant-bucket',
                false
            ).toString()
        ).toBe('http://tenant-bucket.minio:9000/base?policy=')
    })

    it('builds a prefix-aware public-read statement', () => {
        expect(buildPublicReadPolicy('bucket', 'app')).toEqual({
            Version: '2012-10-17',
            Statement: [
                {
                    Sid: 'AllowPublicRead',
                    Effect: 'Allow',
                    Principal: '*',
                    Action: ['s3:GetObject'],
                    Resource: 'arn:aws:s3:::bucket/app/*',
                },
            ],
        })
    })

    it('uses the whole bucket when it has no prefix', () => {
        expect(
            (
                buildPublicReadPolicy('bucket', null).Statement as {
                    Resource: string
                }[]
            )[0]?.Resource
        ).toBe('arn:aws:s3:::bucket/*')
    })

    it('refuses an array as a policy document', () => {
        expect(
            normalizePolicyDocument([] as unknown as Record<string, unknown>)
        ).toEqual({
            ok: false,
            reason: 'A bucket policy must be a JSON object, not an array or a scalar',
        })
    })
})
