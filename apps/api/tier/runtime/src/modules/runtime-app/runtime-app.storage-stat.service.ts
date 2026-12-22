import { Context, Effect } from 'effect'

import {
    runtimeStorageFreeSpaceQuerySchema,
    type RuntimeStorageFreeSpaceQueryInput,
    type RuntimeStorageVolumeStat,
    type RuntimeStorageVolumeStats,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeAppG03Error,
    type RuntimeAppG03ErrorCode,
} from './runtime-app.g03.errors'
import { RuntimeAppG03Repository } from './runtime-app.g03.repository'
import {
    resolveWorkloadStorageBinding,
    type ResolvedStorageBinding,
    type WorkloadStorageSource,
} from './runtime-app.g03.rules'
import {
    STORAGE_STAT_DEPENDENCY,
    STORAGE_STAT_MANUAL_PATH,
    STORAGE_STAT_OBJECT_STORE_DEPENDENCY,
    STORAGE_STAT_OBJECT_STORE_MANUAL_PATH,
    STORAGE_STAT_OBJECT_STORE_REASON,
    STORAGE_STAT_STALE_REASON,
    STORAGE_STAT_UNAVAILABLE_REASON,
    buildFreeSpaceWarnings,
    finiteNonNegativeInt,
} from './runtime-app.storage-stat.rules'
import { VolumeFreeSpaceStatPort } from './runtime-app.storage-stat.port'

export type RuntimeAppStorageStatServiceOptions = {
    readonly now?: () => Date
}

export type RuntimeAppStorageStatServiceShape = {
    readonly freeSpace: (
        claims: WorkloadAssertionClaims,
        query: RuntimeStorageFreeSpaceQueryInput
    ) => Effect.Effect<
        RuntimeStorageVolumeStats,
        RuntimeAppG03Error,
        RuntimeAppG03Repository | VolumeFreeSpaceStatPort
    >
}

function statError(
    code: RuntimeAppG03ErrorCode,
    statusCode: number,
    reason: string,
    message: string,
    details: Record<string, unknown> = {}
): RuntimeAppG03Error {
    return new RuntimeAppG03Error(code, statusCode, reason, message, details)
}

function unknownVolumeStat(input: {
    readonly volumeName: string
    readonly mountPath: string
    readonly provider: RuntimeStorageVolumeStat['provider']
    readonly staleAfterMs: number
    readonly reason: string
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly collectedAt?: string | null
}): RuntimeStorageVolumeStat {
    return {
        volumeName: input.volumeName,
        mountPath: input.mountPath,
        provider: input.provider,
        status: 'unknown',
        totalBytes: null,
        freeBytes: null,
        usedBytes: null,
        inodesTotal: null,
        inodesFree: null,
        collectedAt: input.collectedAt ?? null,
        staleAfterMs: input.staleAfterMs,
        reason: input.reason,
        dependency: input.dependency,
        manualPath: input.manualPath,
        warnings: [],
    }
}

export class RuntimeAppStorageStatService extends Context.Service<
    RuntimeAppStorageStatService,
    RuntimeAppStorageStatServiceShape
>()('runtime/RuntimeAppStorageStatService') {
    static readonly live = class RuntimeAppStorageStatServiceImpl implements RuntimeAppStorageStatServiceShape {
        private readonly now: () => Date

        constructor(options: RuntimeAppStorageStatServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
        }

        private loadSource(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<
            WorkloadStorageSource,
            RuntimeAppG03Error,
            RuntimeAppG03Repository
        > {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppG03Repository
                const source = yield* Effect.tryPromise({
                    try: (signal) => {
                        signal.throwIfAborted()
                        return repository.workloadStorageSource(claims)
                    },
                    catch: () =>
                        statError(
                            'UNAVAILABLE',
                            503,
                            'runtime_app_unavailable',
                            'The storage binding lookup is unavailable'
                        ),
                })
                if (source === null) {
                    return yield* Effect.fail(
                        statError(
                            'NOT_FOUND',
                            404,
                            'deployment_not_found',
                            'Deployment not found'
                        )
                    )
                }
                if (
                    source.deployment.serviceId !== claims.serviceId ||
                    source.deployment.organizationId !==
                        claims.organizationId ||
                    source.service.id !== claims.serviceId ||
                    source.service.organizationId !== claims.organizationId ||
                    source.service.projectId !== claims.projectId
                ) {
                    return yield* Effect.fail(
                        statError(
                            'PERMISSION_DENIED',
                            403,
                            'workload_scope_mismatch',
                            'The deployment binding does not belong to this workload'
                        )
                    )
                }
                return source
            })
        }

        private resolveObjectStoreBinding(
            claims: WorkloadAssertionClaims,
            binding: Extract<ResolvedStorageBinding, { storageType: 's3' }>
        ): Effect.Effect<void, RuntimeAppG03Error, RuntimeAppG03Repository> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppG03Repository
                const bucket = yield* Effect.tryPromise({
                    try: (signal) => {
                        signal.throwIfAborted()
                        return repository.findProjectBucket({
                            projectId: claims.projectId,
                            bucketId: binding.bucketId,
                            bucketRef: binding.bucketRef ?? binding.bucketName,
                        })
                    },
                    catch: () =>
                        statError(
                            'FAILED_PRECONDITION',
                            412,
                            'storage_binding_unavailable',
                            'The workload storage binding references an unavailable bucket'
                        ),
                })
                if (
                    bucket === null ||
                    (bucket.projectId !== null &&
                        bucket.projectId !== claims.projectId) ||
                    bucket.status !== 'ready'
                ) {
                    return yield* Effect.fail(
                        statError(
                            'FAILED_PRECONDITION',
                            412,
                            'storage_binding_unavailable',
                            'The workload storage binding references an unavailable bucket',
                            {
                                ...(bucket === null
                                    ? {}
                                    : { bucketStatus: bucket.status }),
                            }
                        )
                    )
                }
            })
        }

        private volumeStatOf(input: {
            readonly claims: WorkloadAssertionClaims
            readonly binding: Extract<
                ResolvedStorageBinding,
                { storageType: 'volume' | 'local' | 'nfs' }
            >
            readonly staleAfterMs: number
            readonly warnFreeBytes?: number
            readonly warnFreePercent?: number
        }): Effect.Effect<
            RuntimeStorageVolumeStat,
            never,
            VolumeFreeSpaceStatPort
        > {
            return Effect.gen({ self: this }, function* () {
                const port = yield* VolumeFreeSpaceStatPort
                const value = yield* port.stat({
                    mountPath: input.binding.mountPath,
                    volumeName: input.binding.volumeName,
                    staleAfterMs: input.staleAfterMs,
                })
                const base = {
                    volumeName: input.binding.volumeName,
                    mountPath: input.binding.mountPath,
                    provider: input.binding.storageType,
                    staleAfterMs: input.staleAfterMs,
                }
                if (value.status !== 'ok') {
                    return unknownVolumeStat({
                        ...base,
                        reason: value.reason ?? STORAGE_STAT_UNAVAILABLE_REASON,
                        dependency: value.dependency ?? STORAGE_STAT_DEPENDENCY,
                        manualPath:
                            value.manualPath ?? STORAGE_STAT_MANUAL_PATH,
                        collectedAt: value.collectedAt ?? null,
                    })
                }
                const totalBytes = finiteNonNegativeInt(value.totalBytes)
                const freeBytes = finiteNonNegativeInt(value.freeBytes)
                if (totalBytes === null || freeBytes === null) {
                    return unknownVolumeStat({
                        ...base,
                        reason: STORAGE_STAT_UNAVAILABLE_REASON,
                        dependency: STORAGE_STAT_DEPENDENCY,
                        manualPath: STORAGE_STAT_MANUAL_PATH,
                        collectedAt: null,
                    })
                }
                const collectedAt =
                    typeof value.collectedAt === 'string'
                        ? new Date(value.collectedAt)
                        : null
                if (
                    collectedAt === null ||
                    !Number.isFinite(collectedAt.getTime())
                ) {
                    return unknownVolumeStat({
                        ...base,
                        reason: STORAGE_STAT_UNAVAILABLE_REASON,
                        dependency: STORAGE_STAT_DEPENDENCY,
                        manualPath: STORAGE_STAT_MANUAL_PATH,
                        collectedAt: null,
                    })
                }
                const inodesTotal = finiteNonNegativeInt(value.inodesTotal)
                const inodesFree = finiteNonNegativeInt(value.inodesFree)
                const now = this.now()
                const stale =
                    now.getTime() - collectedAt.getTime() > input.staleAfterMs
                const status: RuntimeStorageVolumeStat['status'] = stale
                    ? 'stale'
                    : 'ok'
                const reason = stale ? STORAGE_STAT_STALE_REASON : null
                const usedBytes = Math.max(0, totalBytes - freeBytes)
                const warnings = buildFreeSpaceWarnings({
                    status,
                    totalBytes,
                    freeBytes,
                    inodesTotal,
                    inodesFree,
                    ...(input.warnFreeBytes === undefined
                        ? {}
                        : { warnFreeBytes: input.warnFreeBytes }),
                    ...(input.warnFreePercent === undefined
                        ? {}
                        : { warnFreePercent: input.warnFreePercent }),
                })
                return {
                    volumeName: input.binding.volumeName,
                    mountPath: input.binding.mountPath,
                    provider: input.binding.storageType,
                    status,
                    totalBytes,
                    freeBytes,
                    usedBytes,
                    inodesTotal,
                    inodesFree,
                    collectedAt: collectedAt.toISOString(),
                    staleAfterMs: input.staleAfterMs,
                    reason,
                    dependency: value.dependency ?? null,
                    manualPath: value.manualPath ?? null,
                    warnings,
                }
            })
        }

        freeSpace(
            claims: WorkloadAssertionClaims,
            query: RuntimeStorageFreeSpaceQueryInput
        ): ReturnType<RuntimeAppStorageStatServiceShape['freeSpace']> {
            return Effect.gen({ self: this }, function* () {
                const parsed = runtimeStorageFreeSpaceQuerySchema.safeParse(
                    query ?? {}
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        statError(
                            'INVALID_ARGUMENT',
                            400,
                            'invalid_query',
                            'Storage free-space query is invalid'
                        )
                    )
                }
                const source = yield* this.loadSource(claims)
                const binding = resolveWorkloadStorageBinding(source, claims)
                if (binding === null) {
                    return yield* Effect.fail(
                        statError(
                            'FAILED_PRECONDITION',
                            412,
                            'storage_binding_missing',
                            'The workload has no storage binding'
                        )
                    )
                }
                const now = this.now()
                if (binding.storageType === 's3') {
                    yield* this.resolveObjectStoreBinding(claims, binding)
                    const requested = parsed.data.volumeName
                    if (
                        requested !== undefined &&
                        requested !==
                            (binding.bucketName ??
                                binding.bucketRef ??
                                'object-store')
                    ) {
                        return {
                            serviceId: claims.serviceId,
                            deploymentId: claims.deploymentId,
                            environment: claims.environment,
                            volumes: [],
                            generatedAt: now.toISOString(),
                        }
                    }
                    return {
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        environment: claims.environment,
                        volumes: [
                            unknownVolumeStat({
                                volumeName:
                                    binding.bucketName ??
                                    binding.bucketRef ??
                                    'object-store',
                                mountPath: binding.mountPath,
                                provider: 's3',
                                staleAfterMs: parsed.data.staleAfterMs,
                                reason: STORAGE_STAT_OBJECT_STORE_REASON,
                                dependency:
                                    STORAGE_STAT_OBJECT_STORE_DEPENDENCY,
                                manualPath:
                                    STORAGE_STAT_OBJECT_STORE_MANUAL_PATH,
                            }),
                        ],
                        generatedAt: now.toISOString(),
                    }
                }
                if (
                    parsed.data.volumeName !== undefined &&
                    parsed.data.volumeName !== binding.volumeName
                ) {
                    return {
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        environment: claims.environment,
                        volumes: [],
                        generatedAt: now.toISOString(),
                    }
                }
                const volume = yield* this.volumeStatOf({
                    claims,
                    binding,
                    staleAfterMs: parsed.data.staleAfterMs,
                    ...(parsed.data.warnFreeBytes === undefined
                        ? {}
                        : { warnFreeBytes: parsed.data.warnFreeBytes }),
                    ...(parsed.data.warnFreePercent === undefined
                        ? {}
                        : {
                              warnFreePercent: parsed.data.warnFreePercent,
                          }),
                })
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    volumes: [volume],
                    generatedAt: now.toISOString(),
                }
            })
        }
    }
}
