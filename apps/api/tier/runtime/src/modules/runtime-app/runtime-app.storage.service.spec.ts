import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { BucketCredentialIssuerPort } from '../deployment/storage/buckets/bucket-credential-issuer.port'
import { ObjectStorageConfigPort } from '../deployment/storage/buckets/object-storage-config.port'
import { StorageBucketService } from '../deployment/storage/buckets/storage-bucket.service'

import {
    RuntimeAppG03ForbiddenError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
} from './runtime-app.g03.errors'
import {
    RuntimeAppG03Repository,
    type RuntimeAppBucketRow,
    type RuntimeAppG03AuditEvent,
    type RuntimeAppG03LeaseInsert,
    type RuntimeAppG03LeaseRow,
    type RuntimeAppG03RepositoryShape,
} from './runtime-app.g03.repository'
import {
    RuntimeAppStorageService,
    type RuntimeAppStorageServiceOptions,
} from './runtime-app.storage.service'

import type {
    WorkloadManagedDatabaseRow,
    WorkloadStorageSource,
} from './runtime-app.g03.rules'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const SECRET = 'test-platform-secret'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '11111111-1111-4111-8111-111111111111',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    node: 'node_a',
    projectId: '33333333-3333-4333-8333-333333333333',
    organizationId: '44444444-4444-4444-8444-444444444444',
    environment: 'production',
    environmentId: '55555555-5555-4555-8555-555555555555',
    scopes: ['storage.read', 'storage.write'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

const BUCKET_ID = '77777777-7777-4777-8777-777777777777'
const PRIOR_LEASE_ID = '88888888-8888-4888-8888-888888888888'
const NEW_LEASE_ID = '99999999-9999-4999-8999-999999999999'

function storageSource(
    overrides: Partial<WorkloadStorageSource> = {}
): WorkloadStorageSource {
    return {
        deployment: {
            id: claims.deploymentId,
            organizationId: claims.organizationId,
            serviceId: claims.serviceId,
            environment: claims.environment,
            environmentId: claims.environmentId,
            releaseManifest: {
                source: {
                    sourceType: 'custom',
                    customData: {
                        storage: {
                            type: 's3',
                            s3: { bucket: 'app-bucket' },
                        },
                    },
                },
            },
            metadata: null,
            sourceConfig: null,
        },
        service: {
            id: claims.serviceId,
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            metadata: null,
        },
        ...overrides,
    }
}

function bucketRow(
    overrides: Partial<RuntimeAppBucketRow> = {}
): RuntimeAppBucketRow {
    return {
        id: BUCKET_ID,
        projectId: claims.projectId,
        name: 'app-bucket',
        bucketName: 'app-bucket-store',
        endpoint: 'http://minio:9000',
        region: 'us-east-1',
        prefix: 'tenant',
        forcePathStyle: true,
        status: 'ready',
        ...overrides,
    }
}

function config(overrides: Record<string, unknown> = {}) {
    return {
        backend: 'minio' as const,
        endpoint: 'http://minio:9000',
        publicEndpoint: 'https://objects.example.test',
        region: 'us-east-1',
        forcePathStyle: true,
        accessKeyId: 'ROOT-ACCESS-KEY',
        secretAccessKey: 'ROOT-SECRET-KEY',
        available: true,
        reason: null,
        ...overrides,
    }
}

type HarnessOptions = {
    source?: WorkloadStorageSource | null
    buckets?: RuntimeAppBucketRow[]
    countAllowed?: number
    activeLeases?: RuntimeAppG03LeaseRow[]
    recordAuditFails?: boolean
    insertLeaseFails?: boolean
    config?: ReturnType<typeof config>
    issuer?: {
        issue: (input: {
            bucketName: string
            prefix?: string | null
            expiresSeconds?: number
        }) => Promise<unknown>
        revoke?: (input: { accessKeyId: string }) => Promise<unknown>
    }
}

function harness(options: HarnessOptions = {}) {
    const audits: RuntimeAppG03AuditEvent[] = []
    const leases = [...(options.activeLeases ?? [])]
    const inserts: RuntimeAppG03LeaseInsert[] = []
    const revokes: string[] = []
    const marks: {
        leaseId: string
        status: string
        revokedAt?: Date | null
    }[] = []
    const presigned: {
        method: 'GET' | 'PUT'
        bucketId: string
        key: string
        expiresSeconds: number
        contentType?: string
    }[] = []
    const repositories = new Map<string, WorkloadStorageSource>()
    const source =
        options.source === undefined ? storageSource() : options.source
    if (source !== null) repositories.set(claims.deploymentId, source)
    const bucketList = options.buckets ?? [bucketRow()]

    const repository: RuntimeAppG03RepositoryShape = {
        workloadStorageSource: async (c) =>
            {
            await Promise.resolve();
            return repositories.get(c.deploymentId) ?? null
        },
        findProjectBucket: async (input) => {
            await Promise.resolve();
            const projectId = input.projectId
            return (
                bucketList.find((bucket) => {
                    if (bucket.projectId !== projectId) return false
                    if (input.bucketId) return bucket.id === input.bucketId
                    const ref = input.bucketRef
                    return (
                        ref !== null &&
                        ref !== undefined &&
                        (bucket.name === ref || bucket.bucketName === ref)
                    )
                }) ?? null
            )
        },
        countAllowedPresigns: async (c, since) =>
            {
            await Promise.resolve();
            return options.countAllowed ?? audits.filter(
                      (event) =>
                          event.claims.organizationId === c.organizationId &&
                          event.claims.serviceId === c.serviceId &&
                          event.claims.deploymentId === c.deploymentId &&
                          event.action.startsWith('storage.presign.') &&
                          event.outcome === 'allowed' &&
                          (event.createdAt ?? NOW).getTime() >= since.getTime()
                  ).length
        },
        recordAudit: async (event) => {
            await Promise.resolve();
            if (options.recordAuditFails === true) {
                throw new Error('audit store down')
            }
            audits.push(event)
        },
        activeLeasesForWorkloadBucket: async (_c, _bucketId) =>
            {
            await Promise.resolve();
            return leases.filter(
                (lease) => lease.status === 'active' && lease.id.length > 0
            )
        },
        markLeaseStatus: async (input) => {
            await Promise.resolve();
            marks.push({
                leaseId: input.leaseId,
                status: input.status,
                revokedAt: input.revokedAt,
            })
            const target = leases.find((lease) => lease.id === input.leaseId)
            if (target !== undefined) {
                ;(target as { status: string }).status = input.status
            }
        },
        insertLease: async (input) => {
            await Promise.resolve();
            if (options.insertLeaseFails === true) {
                throw new Error('lease insert failed')
            }
            inserts.push(input)
            leases.push({
                id: NEW_LEASE_ID,
                accessKeyId: input.accessKeyId,
                status: input.status,
                expiresAt: input.expiresAt,
                issuedAt: input.issuedAt,
            })
            return { id: NEW_LEASE_ID }
        },
        managedDatabasesForWorkload: async () =>
            {
            await Promise.resolve();
            return [] as WorkloadManagedDatabaseRow[]
        },
    }

    const bucketsService = {
        presignGet: vi.fn(
            (
                bucketId: string,
                input: { key: string; expiresSeconds: number }
            ) => {
                presigned.push({
                    method: 'GET',
                    bucketId,
                    key: input.key,
                    expiresSeconds: input.expiresSeconds,
                })
                return Effect.succeed({
                    url: `https://objects.example.test/${bucketId}/${input.key}?sig=get`,
                    method: 'GET' as const,
                    expiresAt: new Date(
                        NOW.getTime() + input.expiresSeconds * 1000
                    ).toISOString(),
                    headers: {},
                })
            }
        ),
        presignPut: vi.fn(
            (
                bucketId: string,
                input: {
                    key: string
                    expiresSeconds: number
                    contentType?: string
                }
            ) => {
                presigned.push({
                    method: 'PUT',
                    bucketId,
                    key: input.key,
                    expiresSeconds: input.expiresSeconds,
                    ...(input.contentType === undefined
                        ? {}
                        : { contentType: input.contentType }),
                })
                return Effect.succeed({
                    url: `https://objects.example.test/${bucketId}/${input.key}?sig=put`,
                    method: 'PUT' as const,
                    expiresAt: new Date(
                        NOW.getTime() + input.expiresSeconds * 1000
                    ).toISOString(),
                    headers: {},
                })
            }
        ),
    }

    const issuer = {
        issueBucketCredentials: vi.fn(
            (input: {
                bucketName: string
                prefix?: string | null
                expiresSeconds?: number
            }) => {
                if (options.issuer?.issue !== undefined) {
                    return options.issuer.issue(input)
                }
                return Promise.resolve({
                    ok: true,
                    policy: '{}',
                    credentials: {
                        accessKeyId: 'TEMP-ACCESS-KEY',
                        secretAccessKey: 'TEMP-SECRET-KEY',
                        sessionToken: 'TEMP-SESSION-TOKEN',
                        expiresAt: new Date(
                            NOW.getTime() + 900 * 1000
                        ).toISOString(),
                    },
                })
            }
        ),
        revokeBucketCredentials: vi.fn((input: { accessKeyId: string }) => {
            revokes.push(input.accessKeyId)
            if (options.issuer?.revoke !== undefined) {
                return options.issuer.revoke(input)
            }
            return Promise.resolve({
                ok: true,
                unsupported: false,
                reason: '',
            })
        }),
    }

    const ctx = Context.empty().pipe(
        Context.add(RuntimeAppG03Repository, repository),
        Context.add(StorageBucketService, bucketsService as never),
        Context.add(ObjectStorageConfigPort, options.config ?? config()),
        Context.add(BucketCredentialIssuerPort, issuer as never),
        Context.add(PlatformSecret, {
            get: () => Effect.succeed(SECRET),
            accepted: () => Effect.succeed([SECRET]),
        })
    )
    return {
        audits,
        leases,
        inserts,
        revokes,
        marks,
        presigned,
        issuer,
        bucketsService,
        repository,
        context: ctx,
        serviceOptions: {
            now: () => NOW,
        } satisfies RuntimeAppStorageServiceOptions,
    }
}

function run<A, E>(
    h: ReturnType<typeof harness>,
    effect: (
        service: RuntimeAppStorageServiceShapeName
    ) => Effect.Effect<A, E, any>
): Promise<A> {
    const service = new RuntimeAppStorageService.live(h.serviceOptions)
    return Effect.runPromise(
        effect(service as never).pipe(
            Effect.provide(h.context)
        ) as Effect.Effect<A, E>
    )
}

type RuntimeAppStorageServiceShapeName = InstanceType<
    typeof RuntimeAppStorageService.live
>

function runFlip<A, E>(
    h: ReturnType<typeof harness>,
    effect: (
        service: RuntimeAppStorageServiceShapeName
    ) => Effect.Effect<A, E, any>
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(
            effect(
                new RuntimeAppStorageService.live(h.serviceOptions) as never
            ).pipe(Effect.provide(h.context)) as Effect.Effect<A, E>
        )
    )
}

describe('RuntimeAppStorageService volumes', () => {
    it('returns an honest empty view when the deployment has no binding', async () => {
        const h = harness({
            source: storageSource({
                deployment: {
                    ...storageSource().deployment,
                    releaseManifest: null,
                    metadata: null,
                    sourceConfig: null,
                },
            }),
        })
        const result = await run(h, (service) => service.volumes(claims))
        expect(result).toEqual({
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
            environment: claims.environment,
            storageType: null,
            volumes: [],
            objectStore: null,
            generatedAt: NOW.toISOString(),
        })
    })

    it('returns volume metadata with unknown free space, never fabricated zero', async () => {
        const h = harness({
            source: storageSource({
                deployment: {
                    ...storageSource().deployment,
                    releaseManifest: null,
                    metadata: {
                        storageBinding: {
                            storageType: 'volume',
                            mountPath: '/data',
                            metadata: { volumeName: 'my-volume' },
                        },
                    },
                },
            }),
        })
        const result = await run(h, (service) => service.volumes(claims))
        expect(result.storageType).toBe('volume')
        expect(result.objectStore).toBeNull()
        expect(result.volumes).toEqual([
            {
                name: 'my-volume',
                storageType: 'volume',
                mountPath: '/data',
                readOnly: false,
                freeSpace: {
                    status: 'unknown',
                    bytes: null,
                    reason: 'engine_stat_unavailable',
                },
            },
        ])
    })

    it('resolves s3 metadata from the owned ready bucket and never exposes credentials', async () => {
        const h = harness()
        const result = await run(h, (service) => service.volumes(claims))
        expect(result.storageType).toBe('s3')
        expect(result.volumes).toEqual([])
        expect(result.objectStore).toEqual({
            bucketId: BUCKET_ID,
            bucketName: 'app-bucket-store',
            endpoint: 'https://objects.example.test',
            region: 'us-east-1',
            prefix: 'tenant',
            forcePathStyle: true,
        })
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain('ROOT-ACCESS-KEY')
        expect(serialized).not.toContain('ROOT-SECRET-KEY')
        expect(serialized).not.toContain('accessKeyId')
        expect(serialized).not.toContain('secretAccessKey')
    })

    it('refuses an s3 binding whose bucket is missing or not ready', async () => {
        const missing = harness({ buckets: [] })
        const missingError = await runFlip(missing, (service) =>
            service.volumes(claims)
        )
        expect(missingError).toBeInstanceOf(RuntimeAppG03PreconditionError)
        expect(missingError).toMatchObject({
            reason: 'storage_binding_unavailable',
        })

        const unready = harness({
            buckets: [bucketRow({ status: 'provisioning' })],
        })
        const unreadyError = await runFlip(unready, (service) =>
            service.volumes(claims)
        )
        expect(unreadyError).toMatchObject({ reason: 'bucket_not_ready' })
    })
})

describe('RuntimeAppStorageService presign', () => {
    it('presigns under the bound bucket and records a secret-free audit row', async () => {
        const h = harness()
        const result = await run(h, (service) =>
            service.presign(
                claims,
                { key: 'uploads/a.txt', expiresSeconds: 120 },
                'GET'
            )
        )
        expect(result).toEqual({
            url: `https://objects.example.test/${BUCKET_ID}/uploads/a.txt?sig=get`,
            method: 'GET',
            key: 'uploads/a.txt',
            ttlSeconds: 120,
            expiresAt: new Date(NOW.getTime() + 120_000).toISOString(),
        })
        expect(h.presigned).toEqual([
            {
                method: 'GET',
                bucketId: BUCKET_ID,
                key: 'uploads/a.txt',
                expiresSeconds: 120,
            },
        ])
        expect(h.audits).toHaveLength(1)
        expect(h.audits[0]).toMatchObject({
            action: 'storage.presign.get',
            outcome: 'allowed',
            resourceType: 'storage_object',
            resourceId: 'uploads/a.txt',
            metadata: {
                key: 'uploads/a.txt',
                ttlSeconds: 120,
                bucketId: BUCKET_ID,
            },
        })
        expect(JSON.stringify(h.audits)).not.toContain('ROOT-SECRET-KEY')
        expect(JSON.stringify(h.audits)).not.toContain('TEMP-SECRET-KEY')
    })

    it('supports PUT with contentType and audits storage.presign.put', async () => {
        const h = harness()
        const result = await run(h, (service) =>
            service.presign(
                claims,
                {
                    key: 'uploads/b.txt',
                    expiresSeconds: 60,
                    contentType: 'text/plain',
                },
                'PUT'
            )
        )
        expect(result.method).toBe('PUT')
        expect(h.presigned[0]).toMatchObject({
            method: 'PUT',
            key: 'uploads/b.txt',
            contentType: 'text/plain',
        })
        expect(h.audits[0]).toMatchObject({
            action: 'storage.presign.put',
            outcome: 'allowed',
        })
    })

    it('refuses traversal keys, invalid TTLs and missing bindings before signing', async () => {
        const h = harness()
        const traversal = await runFlip(h, (service) =>
            service.presign(claims, { key: '../secret' }, 'GET')
        )
        expect(traversal).toBeInstanceOf(RuntimeAppG03InvalidArgumentError)
        expect(traversal).toMatchObject({ reason: 'invalid_storage_key' })
        expect(traversal).toMatchObject({ statusCode: 400 })
        expect(h.presigned).toHaveLength(0)
        expect(h.audits.at(-1)).toMatchObject({
            outcome: 'denied',
            reason: 'invalid_storage_key',
        })
        expect(JSON.stringify(h.audits)).not.toContain('../secret')

        const ttl = await runFlip(h, (service) =>
            service.presign(claims, { key: 'a.txt', expiresSeconds: 9 }, 'GET')
        )
        expect(ttl).toMatchObject({ reason: 'invalid_ttl' })

        const volume = harness({
            source: storageSource({
                deployment: {
                    ...storageSource().deployment,
                    releaseManifest: null,
                    metadata: {
                        storageBinding: {
                            storageType: 'volume',
                            mountPath: '/data',
                        },
                    },
                },
            }),
        })
        const missing = await runFlip(volume, (service) =>
            service.presign(claims, { key: 'a.txt' }, 'GET')
        )
        expect(missing).toMatchObject({ reason: 'storage_binding_missing' })
        expect(volume.presigned).toHaveLength(0)
    })

    it('refuses provider unconfigured with 503 not_configured and no secret leak', async () => {
        const h = harness({
            config: config({
                available: false,
                endpoint: null,
                publicEndpoint: null,
                reason: 'OBJECT_STORAGE_ENDPOINT is required',
            }),
        })
        const error = await runFlip(h, (service) =>
            service.presign(claims, { key: 'a.txt' }, 'GET')
        )
        expect(error).toBeInstanceOf(RuntimeAppG03UnavailableError)
        expect(error).toMatchObject({
            statusCode: 503,
            reason: 'not_configured',
        })
        expect(JSON.stringify(error)).not.toContain('ROOT-SECRET-KEY')
        expect(h.presigned).toHaveLength(0)
        expect(h.audits.at(-1)).toMatchObject({
            outcome: 'failed',
            reason: 'not_configured',
        })
    })

    it('enforces a binding-only prefix when the bucket record has no prefix', async () => {
        const base = storageSource()
        const h = harness({
            buckets: [bucketRow({ prefix: null })],
            source: storageSource({
                deployment: {
                    ...base.deployment,
                    metadata: {
                        storageBinding: {
                            storageType: 's3',
                            mountPath: '/workspace/storage',
                            prefix: 'apps',
                        },
                    },
                },
            }),
        })
        const outside = await runFlip(h, (service) =>
            service.presign(claims, { key: 'other/a.txt' }, 'GET')
        )
        expect(outside).toBeInstanceOf(RuntimeAppG03InvalidArgumentError)
        expect(outside).toMatchObject({
            statusCode: 400,
            reason: 'key_outside_prefix',
        })
        expect(h.presigned).toHaveLength(0)

        const inside = await run(h, (service) =>
            service.presign(claims, { key: 'apps/a.txt' }, 'GET')
        )
        expect(inside.key).toBe('apps/a.txt')
        expect(h.presigned[0]?.key).toBe('apps/a.txt')
    })

    it('enforces the persisted per-workload presign quota', async () => {
        const h = harness({ countAllowed: 120 })
        const error = await runFlip(h, (service) =>
            service.presign(claims, { key: 'a.txt' }, 'GET')
        )
        expect(error).toBeInstanceOf(RuntimeAppG03QuotaExceededError)
        expect(error).toMatchObject({
            statusCode: 429,
            reason: 'quota_exceeded',
        })
        expect(h.presigned).toHaveLength(0)
        expect(h.audits.at(-1)).toMatchObject({
            outcome: 'denied',
            reason: 'quota_exceeded',
        })
    })

    it('refuses claims whose deployment/service/project scope does not match', async () => {
        const foreignSource = storageSource({
            service: {
                ...storageSource().service,
                projectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            },
        })
        const h = harness({ source: foreignSource })
        const error = await runFlip(h, (service) =>
            service.presign(claims, { key: 'a.txt' }, 'GET')
        )
        expect(error).toBeInstanceOf(RuntimeAppG03ForbiddenError)
        expect(error).toMatchObject({
            statusCode: 403,
            reason: 'workload_scope_mismatch',
        })
        expect(h.presigned).toHaveLength(0)
        expect(h.audits.at(-1)).toMatchObject({
            outcome: 'denied',
            reason: 'workload_scope_mismatch',
        })
    })

    it('does not mask a successful presign when audit storage fails', async () => {
        const h = harness({ recordAuditFails: true })
        const result = await run(h, (service) =>
            service.presign(claims, { key: 'a.txt' }, 'GET')
        )
        expect(result.key).toBe('a.txt')
    })
})

describe('RuntimeAppStorageService credential redemption', () => {
    it('redeems a lease, revokes prior active leases and never audits secrets', async () => {
        const prior: RuntimeAppG03LeaseRow = {
            id: PRIOR_LEASE_ID,
            accessKeyId: 'OLD-ACCESS-KEY',
            status: 'active',
            issuedAt: new Date(NOW.getTime() - 60_000),
            expiresAt: new Date(NOW.getTime() + 600_000),
        }
        const h = harness({ activeLeases: [prior] })
        const result = await run(h, (service) =>
            service.credentialRedeem(claims, {
                ref: `storage-bucket:${BUCKET_ID}`,
                ttlSeconds: 900,
            })
        )
        expect(result).toMatchObject({
            leaseId: NEW_LEASE_ID,
            ref: `storage-bucket:${BUCKET_ID}`,
            status: 'active',
            bucketId: BUCKET_ID,
            bucketName: 'app-bucket-store',
            endpoint: 'https://objects.example.test',
            region: 'us-east-1',
            prefix: 'tenant',
            forcePathStyle: true,
            issuedAt: NOW.toISOString(),
            expiresAt: new Date(NOW.getTime() + 900_000).toISOString(),
            revokedPriorLeaseIds: [PRIOR_LEASE_ID],
            credentials: {
                accessKeyId: 'TEMP-ACCESS-KEY',
                secretAccessKey: 'TEMP-SECRET-KEY',
                sessionToken: 'TEMP-SESSION-TOKEN',
            },
        })
        expect(h.revokes).toEqual(['OLD-ACCESS-KEY'])
        expect(h.marks).toEqual([
            {
                leaseId: PRIOR_LEASE_ID,
                status: 'revoked',
                revokedAt: NOW,
            },
        ])
        expect(h.inserts).toHaveLength(1)
        expect(h.inserts[0]).toMatchObject({
            bucketId: BUCKET_ID,
            bucketName: 'app-bucket-store',
            prefix: 'tenant',
            accessKeyId: 'TEMP-ACCESS-KEY',
            status: 'active',
            expiresAt: new Date(NOW.getTime() + 900_000),
        })
        expect(h.audits).toHaveLength(1)
        expect(h.audits[0]).toMatchObject({
            action: 'storage.credential.redeem',
            outcome: 'allowed',
            resourceType: 'storage_credential_lease',
            resourceId: NEW_LEASE_ID,
            leaseId: NEW_LEASE_ID,
            metadata: {
                leaseId: NEW_LEASE_ID,
                bucketId: BUCKET_ID,
                ttlSeconds: 900,
            },
        })
        const auditJson = JSON.stringify(h.audits)
        expect(auditJson).not.toContain('TEMP-SECRET-KEY')
        expect(auditJson).not.toContain('TEMP-SESSION-TOKEN')
        expect(auditJson).not.toContain('TEMP-ACCESS-KEY')
        expect(auditJson).not.toContain('OLD-ACCESS-KEY')
        expect(auditJson).not.toContain('ROOT-SECRET-KEY')
    })

    it('marks an expired prior lease expired without revoking it', async () => {
        const prior: RuntimeAppG03LeaseRow = {
            id: PRIOR_LEASE_ID,
            accessKeyId: 'EXPIRED-ACCESS-KEY',
            status: 'active',
            issuedAt: new Date(NOW.getTime() - 1000_000),
            expiresAt: new Date(NOW.getTime() - 1000),
        }
        const h = harness({ activeLeases: [prior] })
        const result = await run(h, (service) =>
            service.credentialRedeem(claims, {
                ref: `storage-bucket:${BUCKET_ID}`,
            })
        )
        expect(result.revokedPriorLeaseIds).toEqual([])
        expect(h.revokes).toEqual([])
        expect(h.marks).toEqual([
            {
                leaseId: PRIOR_LEASE_ID,
                status: 'expired',
                revokedAt: null,
            },
        ])
    })

    it('refuses a foreign credential ref with 404 ref_not_bound without revealing buckets', async () => {
        const h = harness()
        const error = await runFlip(h, (service) =>
            service.credentialRedeem(claims, {
                ref: 'storage-bucket:someone-else',
            })
        )
        expect(error).toBeInstanceOf(RuntimeAppG03NotFoundError)
        expect(error).toMatchObject({
            statusCode: 404,
            reason: 'ref_not_bound',
        })
        expect(h.issuer.issueBucketCredentials).not.toHaveBeenCalled()
        expect(h.audits.at(-1)).toMatchObject({
            outcome: 'denied',
            reason: 'ref_not_bound',
        })
    })

    it('maps unsupported issuer refusals to 412 not_configured', async () => {
        const h = harness({
            issuer: {
                issue: async () => {
                    await Promise.resolve();
                    return {
                    ok: false,
                    unsupported: true,
                    reason: 'External S3 credentials are operator-managed IAM keys',
                }
                },
            },
        })
        const error = await runFlip(h, (service) =>
            service.credentialRedeem(claims, {
                ref: `storage-bucket:${BUCKET_ID}`,
            })
        )
        expect(error).toBeInstanceOf(RuntimeAppG03PreconditionError)
        expect(error).toMatchObject({
            statusCode: 412,
            reason: 'not_configured',
        })
        expect((error).details).toMatchObject(
            {
                dependency: 'object_storage',
            }
        )
        expect(h.audits.at(-1)).toMatchObject({
            outcome: 'failed',
            reason: 'not_configured',
        })
    })

    it('maps a thrown issuer failure to 503 without leaking provider text', async () => {
        const h = harness({
            issuer: {
                issue: async () => {
                    await Promise.resolve();
                    throw new Error('provider failed with LEAKY-SECRET-TOKEN')
                },
            },
        })
        const error = await runFlip(h, (service) =>
            service.credentialRedeem(claims, {
                ref: `storage-bucket:${BUCKET_ID}`,
            })
        )
        expect(error).toBeInstanceOf(RuntimeAppG03UnavailableError)
        expect(error).toMatchObject({
            statusCode: 503,
            reason: 'storage_provider_unavailable',
        })
        const serialized = JSON.stringify(error)
        expect(serialized).not.toContain('LEAKY-SECRET-TOKEN')
        expect(JSON.stringify(h.audits)).not.toContain('LEAKY-SECRET-TOKEN')
    })

    it('fails typed when the lease row cannot be stored and revokes the minted key', async () => {
        const h = harness({ insertLeaseFails: true })
        const error = await runFlip(h, (service) =>
            service.credentialRedeem(claims, {
                ref: `storage-bucket:${BUCKET_ID}`,
            })
        )
        expect(error).toBeInstanceOf(RuntimeAppG03UnavailableError)
        expect(error).toMatchObject({
            statusCode: 503,
            reason: 'storage_lease_store_unavailable',
        })
        expect(h.revokes).toEqual(['TEMP-ACCESS-KEY'])
        expect(JSON.stringify(h.audits)).not.toContain('TEMP-SECRET-KEY')
    })
})
