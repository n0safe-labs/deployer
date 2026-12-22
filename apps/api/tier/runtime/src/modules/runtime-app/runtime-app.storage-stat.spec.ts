import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type WorkloadAssertionClaims,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppG03Repository } from './runtime-app.g03.repository'
import { RuntimeAppStorageStatController } from './runtime-app.storage-stat.controller'
import { VolumeFreeSpaceStatPort } from './runtime-app.storage-stat.port'
import { RuntimeAppStorageStatService } from './runtime-app.storage-stat.service'

import type { WorkloadStorageSource } from './runtime-app.g03.rules'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const SECRET = 'test-platform-secret'
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const baseInput: WorkloadAssertionInput = {
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '11111111-1111-4111-8111-111111111111',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    node: 'node_a',
    projectId: '33333333-3333-4333-8333-333333333333',
    organizationId: '44444444-4444-4444-8444-444444444444',
    environment: 'production',
    environmentId: '55555555-5555-4555-8555-555555555555',
    scopes: ['storage.read'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

const claims: WorkloadAssertionClaims = {
    ...baseInput,
    v: 1,
    kind: 'workload-delegation',
    act: 'node-agent',
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

function sourceWithBinding(
    storageBinding: Record<string, unknown> | null
): WorkloadStorageSource {
    return {
        deployment: {
            id: claims.deploymentId,
            organizationId: claims.organizationId,
            serviceId: claims.serviceId,
            environment: claims.environment,
            environmentId: claims.environmentId,
            releaseManifest: null,
            metadata: storageBinding === null ? null : { storageBinding },
            sourceConfig: null,
        },
        service: {
            id: claims.serviceId,
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            metadata: null,
        },
    }
}

function g03Repository(
    options: {
        readonly source?: WorkloadStorageSource | null
        readonly bucket?: Record<string, unknown> | null
    } = {}
): RuntimeAppG03Repository['Service'] {
    return {
        workloadStorageSource: () =>
            Promise.resolve(
                options.source === undefined
                    ? sourceWithBinding({
                          storageType: 'volume',
                          volumeName: 'data',
                          mountPath: '/workspace/data',
                      })
                    : options.source
            ),
        findProjectBucket: () =>
            Promise.resolve(
                options.bucket === undefined ? null : options.bucket
            ),
        countAllowedPresigns: () => Promise.resolve(0),
        recordAudit: () => Promise.resolve(),
        activeLeasesForWorkloadBucket: () => Promise.resolve([]),
        markLeaseStatus: () => Promise.resolve(),
        insertLease: () => Promise.resolve({ id: 'lease' }),
        managedDatabasesForWorkload: () => Promise.resolve([]),
    } as never
}

function runStat<E, A>(
    effect: Effect.Effect<
        A,
        E,
        RuntimeAppG03Repository | VolumeFreeSpaceStatPort
    >,
    options: {
        readonly repo: RuntimeAppG03Repository['Service']
        readonly port: VolumeFreeSpaceStatPort['Service']
    }
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeAppG03Repository, options.repo),
            Effect.provideService(VolumeFreeSpaceStatPort, options.port)
        )
    )
}

function runStatFailure<E, A>(
    effect: Effect.Effect<
        A,
        E,
        RuntimeAppG03Repository | VolumeFreeSpaceStatPort
    >,
    options: {
        readonly repo: RuntimeAppG03Repository['Service']
        readonly port: VolumeFreeSpaceStatPort['Service']
    }
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(RuntimeAppG03Repository, options.repo),
            Effect.provideService(VolumeFreeSpaceStatPort, options.port)
        )
    )
}

describe('VolumeFreeSpaceStatPort.live', () => {
    it('returns real statfs block/inode values with collectedAt', async () => {
        const port = new VolumeFreeSpaceStatPort.live({
            now: () => NOW,
            statfs: () =>
                Promise.resolve({
                    bsize: 4096,
                    blocks: 1000,
                    bavail: 250,
                    files: 100,
                    ffree: 40,
                }),
        })
        const stat = await Effect.runPromise(
            port.stat({
                mountPath: '/workspace/data',
                volumeName: 'data',
                staleAfterMs: 60_000,
            })
        )
        expect(stat).toMatchObject({
            status: 'ok',
            totalBytes: 4_096_000,
            freeBytes: 1_024_000,
            inodesTotal: 100,
            inodesFree: 40,
            collectedAt: NOW.toISOString(),
        })
    })

    it('returns unknown with no fabricated zero on statfs errors or invalid values', async () => {
        const missing = new VolumeFreeSpaceStatPort.live({
            now: () => NOW,
            statfs: () => {
                const error = new Error('missing') as Error & { code: string }
                error.code = 'ENOENT'
                throw error
            },
        })
        expect(
            await Effect.runPromise(
                missing.stat({
                    mountPath: '/missing',
                    volumeName: 'data',
                    staleAfterMs: 60_000,
                })
            )
        ).toMatchObject({
            status: 'unknown',
            totalBytes: null,
            freeBytes: null,
            inodesTotal: null,
            inodesFree: null,
            collectedAt: null,
            reason: 'volume_stat_unavailable',
            dependency: 'volume-stat',
        })
        const unreachable = new VolumeFreeSpaceStatPort.live({
            statfs: () => {
                const error = new Error('stale nfs') as Error & { code: string }
                error.code = 'ESTALE'
                throw error
            },
        })
        expect(
            await Effect.runPromise(
                unreachable.stat({
                    mountPath: '/nfs',
                    volumeName: 'data',
                    staleAfterMs: 60_000,
                })
            )
        ).toMatchObject({
            status: 'unknown',
            reason: 'volume_stat_unreachable',
            totalBytes: null,
        })
        const garbage = new VolumeFreeSpaceStatPort.live({
            now: () => NOW,
            statfs: () =>
                Promise.resolve({
                    bsize: Number.NaN,
                    blocks: 10,
                    bavail: 5,
                    files: 1,
                    ffree: 1,
                }),
        })
        expect(
            await Effect.runPromise(
                garbage.stat({
                    mountPath: '/data',
                    volumeName: 'data',
                    staleAfterMs: 60_000,
                })
            )
        ).toMatchObject({
            status: 'unknown',
            totalBytes: null,
            freeBytes: null,
        })
    })
})

describe('RuntimeAppStorageStatService', () => {
    const livePort = (values: {
        readonly totalBytes?: number | null
        readonly freeBytes?: number | null
        readonly inodesTotal?: number | null
        readonly inodesFree?: number | null
        readonly collectedAt?: string | null
        readonly status?: 'ok' | 'unknown'
        readonly reason?: string | null
        readonly dependency?: string | null
        readonly manualPath?: string | null
    }) => {
        const stat = vi.fn(() =>
            Effect.succeed({
                status: values.status ?? 'ok',
                totalBytes: values.totalBytes,
                freeBytes: values.freeBytes,
                inodesTotal: values.inodesTotal,
                inodesFree: values.inodesFree,
                collectedAt:
                    values.collectedAt === undefined
                        ? new Date(NOW.getTime() - 1_000).toISOString()
                        : values.collectedAt,
                reason: values.reason ?? null,
                dependency: values.dependency ?? null,
                manualPath: values.manualPath ?? null,
            })
        )
        return { stat } as unknown as VolumeFreeSpaceStatPort['Service'] & {
            stat: typeof stat
        }
    }

    it('computes usedBytes and real warnings from live values', async () => {
        const port = livePort({
            totalBytes: 1000,
            freeBytes: 100,
            inodesTotal: 100,
            inodesFree: 4,
        })
        const service = new RuntimeAppStorageStatService.live({
            now: () => NOW,
        })
        const result = await runStat(
            service.freeSpace(claims, {
                staleAfterMs: 60_000,
                warnFreePercent: 20,
            }),
            { repo: g03Repository(), port }
        )
        expect(result.volumes).toHaveLength(1)
        expect(result.volumes[0]).toMatchObject({
            volumeName: 'data',
            mountPath: '/workspace/data',
            provider: 'volume',
            status: 'ok',
            totalBytes: 1000,
            freeBytes: 100,
            usedBytes: 900,
            inodesTotal: 100,
            inodesFree: 4,
            reason: null,
            staleAfterMs: 60_000,
        })
        expect(
            result.volumes[0]?.warnings.map((warning) => warning.code)
        ).toEqual(['free_space_low', 'inodes_low'])
        expect(result.volumes[0]?.warnings[0]).toMatchObject({
            thresholdBytes: null,
            thresholdPercent: 20,
        })
        expect(result.volumes[0]?.warnings[1]).toMatchObject({
            thresholdBytes: null,
            thresholdPercent: 5,
        })
    })

    it('flags critical free space and warns on byte thresholds', async () => {
        const port = livePort({
            totalBytes: 1000,
            freeBytes: 40,
            inodesTotal: 100,
            inodesFree: 80,
        })
        const service = new RuntimeAppStorageStatService.live({
            now: () => NOW,
        })
        const result = await runStat(
            service.freeSpace(claims, {
                staleAfterMs: 60_000,
                warnFreeBytes: 100,
                warnFreePercent: 10,
            }),
            { repo: g03Repository(), port }
        )
        expect(result.volumes[0]?.warnings).toEqual([
            expect.objectContaining({
                code: 'free_space_critical',
                thresholdBytes: 100,
                thresholdPercent: 10,
            }),
        ])
        const byteOnly = await runStat(
            service.freeSpace(claims, {
                staleAfterMs: 60_000,
                warnFreeBytes: 1500,
            }),
            {
                repo: g03Repository(),
                port: livePort({
                    totalBytes: 10000,
                    freeBytes: 1000,
                    inodesTotal: 100,
                    inodesFree: 80,
                }),
            }
        )
        expect(byteOnly.volumes[0]?.warnings[0]).toMatchObject({
            code: 'free_space_low',
            thresholdBytes: 1500,
            thresholdPercent: null,
        })
    })

    it('marks stale values as stale but keeps the last values', async () => {
        const port = livePort({
            totalBytes: 1000,
            freeBytes: 500,
            inodesTotal: 100,
            inodesFree: 50,
            collectedAt: new Date(NOW.getTime() - 120_000).toISOString(),
        })
        const service = new RuntimeAppStorageStatService.live({
            now: () => NOW,
        })
        const result = await runStat(
            service.freeSpace(claims, {
                staleAfterMs: 60_000,
                warnFreeBytes: 600,
            }),
            { repo: g03Repository(), port }
        )
        expect(result.volumes[0]).toMatchObject({
            status: 'stale',
            reason: 'stale_stat',
            totalBytes: 1000,
            freeBytes: 500,
            usedBytes: 500,
            collectedAt: new Date(NOW.getTime() - 120_000).toISOString(),
        })
        expect(result.volumes[0]?.warnings[0]?.code).toBe('free_space_low')
    })

    it('honestly reports unknown with all numeric fields null and no warnings', async () => {
        const port = livePort({
            status: 'unknown',
            totalBytes: null,
            freeBytes: null,
            collectedAt: null,
            reason: 'volume_stat_unreachable',
            dependency: 'volume-stat',
            manualPath: 'Check the mount',
        })
        const service = new RuntimeAppStorageStatService.live({
            now: () => NOW,
        })
        const result = await runStat(
            service.freeSpace(claims, {
                staleAfterMs: 60_000,
                warnFreePercent: 50,
            }),
            { repo: g03Repository(), port }
        )
        expect(result.volumes[0]).toMatchObject({
            status: 'unknown',
            totalBytes: null,
            freeBytes: null,
            usedBytes: null,
            inodesTotal: null,
            inodesFree: null,
            collectedAt: null,
            reason: 'volume_stat_unreachable',
            dependency: 'volume-stat',
            manualPath: 'Check the mount',
            warnings: [],
        })

        const malformed = await runStat(
            service.freeSpace(claims, { staleAfterMs: 60_000 }),
            {
                repo: g03Repository(),
                port: livePort({
                    status: 'ok',
                    totalBytes: null,
                    freeBytes: null,
                }),
            }
        )
        expect(malformed.volumes[0]).toMatchObject({
            status: 'unknown',
            totalBytes: null,
            freeBytes: null,
            usedBytes: null,
            reason: 'volume_stat_unavailable',
            warnings: [],
        })
    })

    it('returns object-store unsupported/refusal honestly for S3 bindings', async () => {
        const service = new RuntimeAppStorageStatService.live({
            now: () => NOW,
        })
        const port = livePort({})
        const s3Source = sourceWithBinding({
            storageType: 's3',
            mountPath: '/workspace/storage',
            bucketRef: 'app-bucket',
        })
        const result = await runStat(
            service.freeSpace(claims, { staleAfterMs: 60_000 }),
            {
                repo: g03Repository({
                    source: s3Source,
                    bucket: {
                        id: 'bucket-1',
                        projectId: claims.projectId,
                        name: 'app-bucket',
                        bucketName: 'app-bucket-store',
                        status: 'ready',
                    },
                }),
                port,
            }
        )
        expect(result.volumes).toEqual([
            expect.objectContaining({
                provider: 's3',
                status: 'unknown',
                totalBytes: null,
                freeBytes: null,
                usedBytes: null,
                reason: 'object_store_stat_unsupported',
                dependency: 'object-store',
                manualPath: 'Use object-store usage/measure endpoint',
                warnings: [],
            }),
        ])
        expect(
            (port as unknown as { stat: ReturnType<typeof vi.fn> }).stat
        ).not.toHaveBeenCalled()

        const unavailable = await runStatFailure(
            service.freeSpace(claims, { staleAfterMs: 60_000 }),
            {
                repo: g03Repository({ source: s3Source, bucket: null }),
                port,
            }
        )
        expect(unavailable).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'storage_binding_unavailable',
        })
    })

    it('rejects cross-tenant, cross-service and foreign workload bindings honestly', async () => {
        const service = new RuntimeAppStorageStatService.live({
            now: () => NOW,
        })
        const port = livePort({})
        const base = sourceWithBinding({
            storageType: 'volume',
            volumeName: 'data',
            mountPath: '/workspace/data',
        })
        const mismatches: WorkloadStorageSource[] = [
            {
                ...base,
                deployment: {
                    ...base.deployment,
                    organizationId: '99999999-9999-4999-8999-999999999999',
                },
            },
            {
                ...base,
                deployment: {
                    ...base.deployment,
                    serviceId: '99999999-9999-4999-8999-999999999999',
                },
            },
            {
                ...base,
                deployment: {
                    ...base.deployment,
                    environmentId: '66666666-6666-4666-8666-666666666666',
                },
                service: {
                    ...base.service,
                    projectId: '88888888-8888-4888-8888-888888888888',
                },
            },
            {
                ...base,
                service: {
                    ...base.service,
                    organizationId: '99999999-9999-4999-8999-999999999999',
                },
            },
        ]
        for (const source of mismatches) {
            const error = await runStatFailure(
                service.freeSpace(claims, { staleAfterMs: 60_000 }),
                { repo: g03Repository({ source }), port }
            )
            expect(error).toMatchObject({
                code: 'PERMISSION_DENIED',
                statusCode: 403,
                reason: 'workload_scope_mismatch',
            })
        }
        expect(
            (port as unknown as { stat: ReturnType<typeof vi.fn> }).stat
        ).not.toHaveBeenCalled()

        const missing = await runStatFailure(
            service.freeSpace(claims, { staleAfterMs: 60_000 }),
            { repo: g03Repository({ source: null }), port }
        )
        expect(missing).toMatchObject({
            code: 'NOT_FOUND',
            statusCode: 404,
            reason: 'deployment_not_found',
        })
        expect(
            (port as unknown as { stat: ReturnType<typeof vi.fn> }).stat
        ).not.toHaveBeenCalled()
    })

    it('rejects missing bindings, filters other volumes and validates query', async () => {
        const service = new RuntimeAppStorageStatService.live({
            now: () => NOW,
        })
        const port = livePort({})
        const missing = await runStatFailure(
            service.freeSpace(claims, { staleAfterMs: 60_000 }),
            {
                repo: g03Repository({
                    source: sourceWithBinding(null),
                }),
                port,
            }
        )
        expect(missing).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'storage_binding_missing',
        })
        const filtered = await runStat(
            service.freeSpace(claims, {
                staleAfterMs: 60_000,
                volumeName: 'other',
            }),
            { repo: g03Repository(), port }
        )
        expect(filtered.volumes).toEqual([])
        const invalid = await runStatFailure(
            service.freeSpace(claims, { staleAfterMs: 10 }),
            { repo: g03Repository(), port }
        )
        expect(invalid).toMatchObject({
            code: 'INVALID_ARGUMENT',
            reason: 'invalid_query',
        })
    })
})

describe('RuntimeAppStorageStatController', () => {
    const controller = new RuntimeAppStorageStatController()

    function contextFor(
        options: {
            readonly token?: string
            readonly source?: WorkloadStorageSource | null
            readonly port?: VolumeFreeSpaceStatPort['Service']
        } = {}
    ) {
        const headers = new Headers()
        if (options.token !== undefined) {
            headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
        }
        return {
            request: new Request(
                'http://svc-runtime.test/app/v1/runtime/storage/free-space',
                { headers }
            ),
            ...effectContext(
                Context.empty().pipe(
                    Context.add(PlatformSecret, {
                        get: () => Effect.succeed(SECRET),
                        accepted: () => Effect.succeed([SECRET]),
                    }),
                    Context.add(
                        RuntimeAppG03Repository,
                        g03Repository({ source: options.source })
                    ),
                    Context.add(
                        RuntimeAppStorageStatService,
                        new RuntimeAppStorageStatService.live({
                            now: () => NOW,
                        })
                    ),
                    Context.add(
                        VolumeFreeSpaceStatPort,
                        options.port ??
                            ({
                                stat: () =>
                                    Effect.succeed({
                                        status: 'ok' as const,
                                        totalBytes: 4096,
                                        freeBytes: 2048,
                                        inodesTotal: 10,
                                        inodesFree: 10,
                                        collectedAt: new Date(
                                            NOW.getTime() - 1_000
                                        ).toISOString(),
                                        reason: null,
                                        dependency: null,
                                        manualPath: null,
                                    }),
                            })
                    )
                )
            ),
        }
    }

    function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
        return signWorkloadAssertion(
            SECRET,
            { ...baseInput, ...overrides },
            NOW_SECONDS
        )
    }

    it('serves free-space with storage.read and enforces auth scopes', async () => {
        const result = await callProcedure<unknown>(
            controller.freeSpace(),
            { query: { staleAfterMs: 60000 } },
            contextFor({ token: token() })
        )
        expect(result).toMatchObject({
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
            environment: 'production',
            volumes: [
                {
                    volumeName: 'data',
                    provider: 'volume',
                    status: 'ok',
                    totalBytes: 4096,
                    freeBytes: 2048,
                    usedBytes: 2048,
                    warnings: [],
                },
            ],
        })
        await expect(
            callProcedure(
                controller.freeSpace(),
                { query: {} },
                contextFor({
                    token: token({ scopes: ['identity'] }),
                })
            )
        ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
        await expect(
            callProcedure(controller.freeSpace(), { query: {} }, contextFor({}))
        ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    })
})
