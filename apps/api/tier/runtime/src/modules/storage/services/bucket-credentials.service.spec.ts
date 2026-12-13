import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import type { StorageBucketView } from '@deployer/runtime-contracts/modules/storage-buckets'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../core/runtime.errors'
import { BucketCredentialIssuerPort } from '../../deployment/storage/buckets/bucket-credential-issuer.port'
import { ObjectStorageConfigPort } from '../../deployment/storage/buckets/object-storage-config.port'
import { ObjectStorageUnavailable } from '../../deployment/storage/buckets/object-storage-unavailable.error'
import { StorageBucketRepository } from '../../deployment/storage/buckets/storage-bucket.repository'
import {
    StorageBucketService,
    type StorageBucketServiceShape,
} from '../../deployment/storage/buckets/storage-bucket.service'
import {
    BucketCredentialRepository,
    type BucketCredentialRecord,
    type BucketCredentialRepositoryShape,
    type BucketCredentialRotationInput,
} from '../repositories/bucket-credentials.repository'
import { StorageProductTransport } from '../storage-product.ports'

import {
    BucketCredentialsService,
    type BucketCredentialsServiceShape,
} from './bucket-credentials.service'

const NOW = new Date('2026-12-13T00:00:00.000Z')
const BUCKET_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const OLD_KEY = 'OLDACCESSKEY'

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
    accessKeyId: 'LIVEKEY',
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

function credentialRow(
    overrides: Partial<BucketCredentialRecord> = {}
): BucketCredentialRecord {
    return {
        id: '33333333-3333-4333-8333-333333333333',
        bucketId: BUCKET_ID,
        accessKeyId: OLD_KEY,
        status: 'active',
        origin: 'minio-sts',
        issuedAt: NOW,
        expiresAt: null,
        revokedAt: null,
        issuedBy: 'user-1',
        metadata: null,
        createdAt: NOW,
        ...overrides,
    }
}

function createRepository(seed: BucketCredentialRecord[] = []) {
    const state = {
        rows: new Map(seed.map((row) => [row.accessKeyId, row])),
        rotations: [] as BucketCredentialRotationInput[],
    }
    const repository: BucketCredentialRepositoryShape = {
        list: (bucketId) =>
            Effect.succeed(
                [...state.rows.values()].filter(
                    (row) => row.bucketId === bucketId
                )
            ),
        find: (bucketId, accessKeyId) =>
            Effect.succeed(
                [...state.rows.values()].find(
                    (row) =>
                        row.bucketId === bucketId &&
                        row.accessKeyId === accessKeyId
                ) ?? null
            ),
        recordRotation: (input) =>
            Effect.sync(() => {
                state.rotations.push(input)
                for (const [key, row] of state.rows) {
                    if (
                        row.bucketId === input.bucketId &&
                        key !== input.accessKeyId &&
                        row.status === 'active'
                    ) {
                        state.rows.set(key, {
                            ...row,
                            status: 'revoked',
                            revokedAt: NOW,
                        })
                    }
                }
                const created: BucketCredentialRecord = {
                    id: '44444444-4444-4444-8444-444444444444',
                    bucketId: input.bucketId,
                    accessKeyId: input.accessKeyId,
                    status: 'active',
                    origin: input.origin,
                    issuedAt: input.issuedAt,
                    expiresAt: null,
                    revokedAt: null,
                    issuedBy: input.issuedBy,
                    metadata: null,
                    createdAt: NOW,
                }
                state.rows.set(created.accessKeyId, created)
                return { created, revoked: 1 }
            }),
        revoke: (bucketId, accessKeyId, revokedAt) =>
            Effect.sync(() => {
                const current = [...state.rows.values()].find(
                    (row) =>
                        row.bucketId === bucketId &&
                        row.accessKeyId === accessKeyId
                )
                if (current === undefined) return null
                const next: BucketCredentialRecord = {
                    ...current,
                    status: 'revoked',
                    revokedAt,
                }
                state.rows.set(accessKeyId, next)
                return next
            }),
    }
    return { state, repository }
}

function bucketService(
    overrides: {
        readonly current?: StorageBucketView
        readonly rotated?: StorageBucketView
        readonly rotateError?: ObjectStorageUnavailable
    } = {}
): StorageBucketServiceShape {
    return {
        findById: () => Effect.succeed(overrides.current ?? BUCKET),
        rotateCredentials: () =>
            overrides.rotateError !== undefined
                ? Effect.fail(overrides.rotateError)
                : Effect.succeed(
                      overrides.rotated ?? {
                          ...BUCKET,
                          accessKeyId: 'NEWKEY',
                      }
                  ),
    } as unknown as StorageBucketServiceShape
}

function run<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    deps: {
        readonly repository: BucketCredentialRepositoryShape
        readonly buckets?: StorageBucketServiceShape
    }
): Promise<A> {
    return runPromiseUnwrapped(
        effect.pipe(
            Effect.provideService(BucketCredentialRepository, deps.repository),
            Effect.provideService(
                StorageBucketService,
                deps.buckets ?? bucketService()
            ),
            Effect.provideService(StorageProductTransport, {
                now: () => NOW,
            }),
            // The bucket service's method types name the tags its real impl
            // yields; the fakes above never use them, but the program's
            // environment still has to name them.
            Effect.provideService(RuntimeDb, {} as never),
            Effect.provideService(RuntimeDatabasePort, {} as never),
            Effect.provideService(StorageBucketRepository, {} as never),
            Effect.provideService(ObjectStorageConfigPort, {} as never),
            Effect.provideService(BucketCredentialIssuerPort, {} as never)
        ) as unknown as Effect.Effect<A, E>
    )
}

const service: BucketCredentialsServiceShape = BucketCredentialsService.live

describe('BucketCredentialsService', () => {
    it('records the rotated key and revokes the previous active row', async () => {
        const { state, repository } = createRepository([credentialRow()])
        const result = await run(service.rotate(BUCKET_ID, {}, 'user-2'), {
            repository,
        })

        expect(result.credential.accessKeyId).toBe('NEWKEY')
        expect(result.credential.status).toBe('active')
        expect(result.credential.isCurrent).toBe(true)
        expect(result.credential.origin).toBe('minio-sts')
        expect(result.credential.expiresAt).toBeNull()
        expect(result.notes.join(' ')).toContain('expire on their own')
        expect(state.rotations).toHaveLength(1)
        expect(state.rows.get(OLD_KEY)?.status).toBe('revoked')
        expect(state.rows.get(OLD_KEY)?.revokedAt).toEqual(NOW)
    })

    it('refuses to revoke the bucket’s live access key', async () => {
        const { state, repository } = createRepository([
            credentialRow({ accessKeyId: 'LIVEKEY' }),
        ])
        const error = await run(
            service.revoke(BUCKET_ID, { accessKeyId: 'LIVEKEY' }),
            { repository }
        ).catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(String((error as Error).message)).toContain('rotate')
        expect(state.rows.get('LIVEKEY')?.status).toBe('active')
    })

    it('records an old key as revoked and never claims a backend revocation', async () => {
        const { state, repository } = createRepository([credentialRow()])
        const result = await run(
            service.revoke(BUCKET_ID, { accessKeyId: OLD_KEY }),
            { repository }
        )

        expect(result.backendRevocation).toBe('recorded-only')
        expect(result.reason).toContain('no per-key revoke')
        expect(result.credential.status).toBe('revoked')
        expect(result.credential.revokedAt).toBe(NOW.toISOString())
        expect(state.rows.get(OLD_KEY)?.status).toBe('revoked')
    })

    it('lists the ledger with isCurrent from the bucket row and no secret', async () => {
        const { repository } = createRepository([
            credentialRow({ accessKeyId: 'LIVEKEY' }),
            credentialRow({
                accessKeyId: OLD_KEY,
                status: 'revoked',
                revokedAt: NOW,
            }),
        ])
        const result = await run(service.list(BUCKET_ID), { repository })

        const current = result.data.find(
            (credential) => credential.accessKeyId === 'LIVEKEY'
        )
        const old = result.data.find(
            (credential) => credential.accessKeyId === OLD_KEY
        )
        expect(current?.isCurrent).toBe(true)
        expect(old?.isCurrent).toBe(false)
        expect(old?.backendRevocation).toBe('recorded-only')
        expect(JSON.stringify(result)).not.toContain('secret')
        expect(JSON.stringify(result)).not.toContain('secretAccessKey')
    })

    it('refuses rotation for an external-S3 bucket as operator-managed and records nothing', async () => {
        const { state, repository } = createRepository([credentialRow()])
        const refusal = new ObjectStorageUnavailable({
            reason: 'External S3 credentials are operator-managed; rotate them in the operator IAM and update the bucket',
        })
        const error = await run(service.rotate(BUCKET_ID, {}, 'user-2'), {
            repository,
            buckets: bucketService({ rotateError: refusal }),
        }).catch((cause: unknown) => cause)

        expect(error).toBe(refusal)
        expect(error).toBeInstanceOf(ObjectStorageUnavailable)
        expect((error as { kind?: unknown }).kind).toBe('dependency_missing')
        expect(state.rotations).toHaveLength(0)
        expect(state.rows.get(OLD_KEY)?.status).toBe('active')
    })

    it('propagates the unavailable refusal unchanged when the issuer cannot mint', async () => {
        const { state, repository } = createRepository([credentialRow()])
        const refusal = new ObjectStorageUnavailable({
            reason: 'OBJECT_STORAGE_ENDPOINT is required',
        })
        const error = await run(service.rotate(BUCKET_ID, {}, 'user-2'), {
            repository,
            buckets: bucketService({ rotateError: refusal }),
        }).catch((cause: unknown) => cause)

        expect(error).toBe(refusal)
        expect((error as { kind?: unknown }).kind).toBe('dependency_missing')
        expect(state.rotations).toHaveLength(0)
        expect(state.rows.get(OLD_KEY)?.status).toBe('active')
    })

    it('never carries a secret field in any credential view (exact key set)', async () => {
        const { repository } = createRepository([
            credentialRow({ accessKeyId: 'LIVEKEY' }),
        ])
        const allowed = [
            'accessKeyId',
            'backendRevocation',
            'expiresAt',
            'id',
            'isCurrent',
            'issuedAt',
            'origin',
            'revokedAt',
            'status',
        ]
        const listed = await run(service.list(BUCKET_ID), { repository })
        for (const view of listed.data) {
            expect(Object.keys(view).sort()).toEqual(allowed)
        }
        const rotated = await run(service.rotate(BUCKET_ID, {}, 'user-2'), {
            repository,
        })
        expect(Object.keys(rotated.credential).sort()).toEqual(allowed)
        const serialized = JSON.stringify({ listed, rotated })
        expect(serialized).not.toContain('secretAccessKey')
        expect(serialized).not.toContain('secret_access_key_sealed')
        expect(serialized).not.toContain('sealedSecret')
    })

    it('marks an operator-origin key as revocable in the operator account', async () => {
        const { repository } = createRepository([
            credentialRow({ origin: 'operator' }),
        ])
        const result = await run(service.list(BUCKET_ID), { repository })
        expect(result.data[0]?.backendRevocation).toBe('supported')
    })
})
