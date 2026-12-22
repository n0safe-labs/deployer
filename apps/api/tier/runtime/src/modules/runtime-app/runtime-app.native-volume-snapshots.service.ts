import { Context, Effect, Result } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import {
    runtimeVolumeSnapshotBackupInputSchema,
    runtimeVolumeSnapshotRestoreInputSchema,
    runtimeVolumeSnapshotsListQuerySchema,
    type RuntimeVolumeSnapshotDelete,
    type RuntimeVolumeSnapshotOperation,
    type RuntimeVolumeSnapshotOperationEnvelope,
    type RuntimeVolumeSnapshotsList,
    type RuntimeVolumeSnapshotsListQuery,
} from '@deployer/runtime-app-contracts/modules/volume-snapshots/index'

import {
    KubernetesVolumeSnapshotAdapter,
    type KubernetesSnapshotBackupInput,
    type KubernetesSnapshotDeleteInput,
    type KubernetesSnapshotRestoreInput,
} from '../runners/kubernetes/volume-snapshot/kubernetes-volume-snapshot.adapter'
import {
    NomadVolumeSnapshotAdapter,
    type NomadSnapshotBackupInput,
    type NomadSnapshotDeleteInput,
    type NomadSnapshotRestoreInput,
} from '../runners/nomad/volume-snapshot/nomad-volume-snapshot.adapter'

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
import { NativeVolumeSnapshotError } from './runtime-app.native-volume-snapshots.errors'
import {
    RuntimeAppNativeVolumeSnapshotsRepository,
    type RuntimeVolumeSnapshotOperationPatch,
    type RuntimeVolumeSnapshotOperationRow,
} from './runtime-app.native-volume-snapshots.repository'
import {
    decodeVolumeSnapshotCursor,
    encodeVolumeSnapshotCursor,
    isUuid,
    normalizeSnapshotIdempotencyKey,
    sanitizeSnapshotMessage,
    snapshotRequestHashOf,
} from './runtime-app.native-volume-snapshots.rules'

import type {
    NativeVolumeSnapshotOutcome,
    NativeVolumeSnapshotProvider,
    NativeVolumeSnapshotRequest,
    NativeVolumeSnapshotRefusal,
} from './runtime-app.native-volume-snapshots.port'

export type RuntimeAppNativeVolumeSnapshotsServiceOptions = {
    readonly now?: () => Date
}

export type RuntimeNativeVolumeSnapshotRequirements =
    | RuntimeAppNativeVolumeSnapshotsRepository
    | RuntimeAppG03Repository
    | KubernetesVolumeSnapshotAdapter
    | NomadVolumeSnapshotAdapter

export type RuntimeAppNativeVolumeSnapshotsServiceShape = {
    readonly list: (
        claims: WorkloadAssertionClaims,
        query: RuntimeVolumeSnapshotsListQuery
    ) => Effect.Effect<
        RuntimeVolumeSnapshotsList,
        RuntimeAppG03Error,
        RuntimeAppNativeVolumeSnapshotsRepository | RuntimeAppG03Repository
    >
    readonly backupOperation: (
        claims: WorkloadAssertionClaims,
        input: {
            readonly volumeName: string
            readonly provider: NativeVolumeSnapshotProvider
            readonly snapshotClass?: string | undefined
        },
        idempotencyKey?: string
    ) => Effect.Effect<
        RuntimeVolumeSnapshotOperationEnvelope,
        RuntimeAppG03Error,
        RuntimeNativeVolumeSnapshotRequirements
    >
    readonly restoreOperation: (
        claims: WorkloadAssertionClaims,
        operationId: string,
        input: {
            readonly confirm: boolean
            readonly targetVolumeName?: string | undefined
        },
        idempotencyKey?: string
    ) => Effect.Effect<
        RuntimeVolumeSnapshotOperationEnvelope,
        RuntimeAppG03Error,
        RuntimeNativeVolumeSnapshotRequirements
    >
    readonly deleteOperation: (
        claims: WorkloadAssertionClaims,
        operationId: string,
        idempotencyKey?: string
    ) => Effect.Effect<
        RuntimeVolumeSnapshotDelete,
        RuntimeAppG03Error,
        RuntimeNativeVolumeSnapshotRequirements
    >
    readonly backup: (
        input: NativeVolumeSnapshotRequest
    ) => Effect.Effect<
        NativeVolumeSnapshotOutcome,
        RuntimeAppG03Error,
        RuntimeNativeVolumeSnapshotRequirements
    >
    readonly restore: (
        input: NativeVolumeSnapshotRequest
    ) => Effect.Effect<
        NativeVolumeSnapshotOutcome,
        RuntimeAppG03Error,
        RuntimeNativeVolumeSnapshotRequirements
    >
    readonly delete: (
        input: NativeVolumeSnapshotRequest
    ) => Effect.Effect<
        NativeVolumeSnapshotOutcome,
        RuntimeAppG03Error,
        RuntimeNativeVolumeSnapshotRequirements
    >
}

function g03Error(
    code: RuntimeAppG03ErrorCode,
    statusCode: number,
    reason: string,
    message: string,
    details: Record<string, unknown> = {}
): RuntimeAppG03Error {
    return new RuntimeAppG03Error(code, statusCode, reason, message, details)
}

function codeForStatus(statusCode: number): RuntimeAppG03ErrorCode {
    switch (statusCode) {
        case 400:
            return 'INVALID_ARGUMENT'
        case 401:
        case 403:
            return 'PERMISSION_DENIED'
        case 404:
            return 'NOT_FOUND'
        case 409:
            return 'CONFLICT'
        case 412:
            return 'FAILED_PRECONDITION'
        case 429:
            return 'RESOURCE_EXHAUSTED'
        default:
            return 'UNAVAILABLE'
    }
}

function mapNativeError(error: NativeVolumeSnapshotError): RuntimeAppG03Error {
    const dependency =
        typeof error.details.dependency === 'string'
            ? error.details.dependency
            : null
    const manualPath =
        typeof error.details.manualPath === 'string'
            ? error.details.manualPath
            : null
    return g03Error(
        codeForStatus(error.statusCode),
        error.statusCode,
        error.code,
        sanitizeSnapshotMessage(error.reason),
        {
            ...error.details,
            dependency,
            manualPath,
            reason: error.code,
        }
    )
}

function toOperationDto(
    row: RuntimeVolumeSnapshotOperationRow
): RuntimeVolumeSnapshotOperation {
    const refusal: NativeVolumeSnapshotRefusal | null =
        row.refusalCode === null
            ? null
            : {
                  code: row.refusalCode,
                  dependency: row.dependency,
                  manualPath: row.manualPath,
                  message: row.error ?? 'Volume snapshot operation was refused',
              }
    return {
        id: row.id,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        provider: row.provider,
        volumeName: row.volumeName,
        kind: row.kind,
        status: row.status,
        externalNamespace: row.externalNamespace,
        externalName: row.externalName,
        externalUid: row.externalUid,
        snapshotClass: row.snapshotClass,
        artifactRef: row.artifactRef,
        restoreTargetVolume: row.restoreTargetVolume,
        sizeBytes: row.sizeBytes,
        checksum: row.checksum,
        refusal,
        error: row.error,
        createdAt: row.createdAt.toISOString(),
        startedAt: row.startedAt.toISOString(),
        finishedAt:
            row.finishedAt === null ? null : row.finishedAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function outcomeOfOperation(
    operation: RuntimeVolumeSnapshotOperation
): NativeVolumeSnapshotOutcome {
    return {
        operationId: operation.id,
        status: operation.status === 'running' ? 'pending' : operation.status,
        externalNamespace: operation.externalNamespace,
        externalName: operation.externalName,
        externalUid: operation.externalUid,
        artifactRef: operation.artifactRef,
        sizeBytes: operation.sizeBytes,
        checksum: operation.checksum,
        refusal: operation.refusal,
        ...(operation.error === null ? {} : { message: operation.error }),
    }
}

function looksLikeUniqueViolation(error: unknown): boolean {
    if (!(error instanceof Error)) {
        return (
            typeof error === 'string' &&
            /23505|duplicate key|unique constraint|already exists/i.test(error)
        )
    }
    const code = (error as { code?: unknown }).code
    const text = `${error.message} ${typeof code === 'string' ? code : ''}`
    return /23505|duplicate key|unique constraint|already exists/i.test(text)
}

function attemptStore<T>(
    fn: () => Promise<T>,
    reason = 'volume_snapshot_ledger_unavailable'
): Effect.Effect<T, RuntimeAppG03Error> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: () =>
            g03Error(
                'UNAVAILABLE',
                503,
                reason,
                'The volume snapshot operation ledger is unavailable'
            ),
    })
}

export class RuntimeAppNativeVolumeSnapshotsService extends Context.Service<
    RuntimeAppNativeVolumeSnapshotsService,
    RuntimeAppNativeVolumeSnapshotsServiceShape
>()('runtime/RuntimeAppNativeVolumeSnapshotsService') {
    static readonly live = class RuntimeAppNativeVolumeSnapshotsServiceImpl implements RuntimeAppNativeVolumeSnapshotsServiceShape {
        private readonly now: () => Date

        constructor(
            options: RuntimeAppNativeVolumeSnapshotsServiceOptions = {}
        ) {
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
                const source = yield* attemptStore(
                    () => repository.workloadStorageSource(claims),
                    'runtime_app_unavailable'
                )
                if (source === null) {
                    return yield* Effect.fail(
                        g03Error(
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
                        g03Error(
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

        private resolveOwnVolume(
            claims: WorkloadAssertionClaims,
            volumeName: string
        ): Effect.Effect<
            Extract<
                ResolvedStorageBinding,
                { storageType: 'volume' | 'local' | 'nfs' }
            >,
            RuntimeAppG03Error,
            RuntimeAppG03Repository
        > {
            return Effect.gen(
                {
                    self: this,
                },
                function* () {
                    const source = yield* this.loadSource(claims)
                    const binding = resolveWorkloadStorageBinding(
                        source,
                        claims
                    )
                    if (
                        binding === null ||
                        binding.storageType === 's3' ||
                        binding.volumeName !== volumeName
                    ) {
                        return yield* Effect.fail(
                            g03Error(
                                'NOT_FOUND',
                                404,
                                'volume_not_found',
                                'Storage volume not found for this workload'
                            )
                        )
                    }
                    return binding
                }
            )
        }

        private audit(
            claims: WorkloadAssertionClaims,
            event: {
                readonly action: string
                readonly resourceId: string | null
                readonly outcome: 'allowed' | 'denied' | 'failed'
                readonly reason: string | null
                readonly metadata: Record<string, unknown>
            }
        ): Effect.Effect<
            void,
            never,
            RuntimeAppNativeVolumeSnapshotsRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const repository =
                    yield* RuntimeAppNativeVolumeSnapshotsRepository
                yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        await repository.recordAudit({
                            claims,
                            action: event.action,
                            resourceType: 'volume_snapshot',
                            resourceId: event.resourceId,
                            outcome: event.outcome,
                            reason: event.reason,
                            metadata: event.metadata,
                            createdAt: this.now(),
                        })
                        signal.throwIfAborted()
                    },
                    catch: () => null,
                }).pipe(Effect.catch(() => Effect.void))
            })
        }

        private auditFailure(
            claims: WorkloadAssertionClaims,
            action: string,
            error: RuntimeAppG03Error,
            metadata: Record<string, unknown>
        ): Effect.Effect<
            void,
            never,
            RuntimeAppNativeVolumeSnapshotsRepository
        > {
            return this.audit(claims, {
                action,
                resourceId:
                    typeof metadata.operationId === 'string'
                        ? metadata.operationId
                        : null,
                outcome:
                    error.code === 'PERMISSION_DENIED' ||
                    error.code === 'INVALID_ARGUMENT'
                        ? 'denied'
                        : 'failed',
                reason: error.reason,
                metadata,
            })
        }

        private beginOperation(input: {
            readonly claims: WorkloadAssertionClaims
            readonly kind: 'backup' | 'restore' | 'delete'
            readonly provider: NativeVolumeSnapshotProvider
            readonly volumeName: string
            readonly snapshotClass: string | null
            readonly restoreTargetVolume: string | null
            readonly idempotencyKey: string | null
            readonly requestHash: string
            readonly metadata: Record<string, unknown>
            readonly initial?: {
                readonly externalNamespace?: string | null
                readonly externalName?: string | null
                readonly externalUid?: string | null
                readonly artifactRef?: string | null
                readonly checksum?: string | null
            }
        }): Effect.Effect<
            {
                readonly row: RuntimeVolumeSnapshotOperationRow
                readonly replayed: boolean
            },
            RuntimeAppG03Error,
            RuntimeAppNativeVolumeSnapshotsRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const repository =
                    yield* RuntimeAppNativeVolumeSnapshotsRepository
                const idempotencyKey = input.idempotencyKey
                if (idempotencyKey !== null) {
                    const existing = yield* attemptStore(() =>
                        repository.findByIdempotencyKey(
                            input.claims,
                            input.kind,
                            idempotencyKey
                        )
                    )
                    if (existing !== null) {
                        if (existing.requestHash === input.requestHash) {
                            return { row: existing, replayed: true }
                        }
                        return yield* Effect.fail(
                            g03Error(
                                'CONFLICT',
                                409,
                                'idempotency_conflict',
                                'Idempotency key was already used for a different volume snapshot request',
                                {
                                    idempotencyKey: input.idempotencyKey,
                                }
                            )
                        )
                    }
                }
                const now = this.now()
                const claims = input.claims
                const inserted = yield* Effect.result(
                    Effect.tryPromise({
                        try: (signal) => {
                            signal.throwIfAborted()
                            return repository.insertOperation({
                                organizationId: claims.organizationId,
                                projectId: claims.projectId,
                                environmentId: claims.environmentId,
                                environment: claims.environment,
                                serviceId: claims.serviceId,
                                deploymentId: claims.deploymentId,
                                workloadId: claims.sub,
                                provider: input.provider,
                                volumeName: input.volumeName,
                                kind: input.kind,
                                status: 'pending',
                                externalNamespace:
                                    input.initial?.externalNamespace ?? null,
                                externalName:
                                    input.initial?.externalName ?? null,
                                externalUid: input.initial?.externalUid ?? null,
                                externalResourceVersion: null,
                                snapshotClass: input.snapshotClass,
                                artifactRef: input.initial?.artifactRef ?? null,
                                restoreTargetVolume: input.restoreTargetVolume,
                                idempotencyKey: input.idempotencyKey,
                                requestHash: input.requestHash,
                                sizeBytes: 0,
                                checksum: input.initial?.checksum ?? null,
                                refusalCode: null,
                                dependency: null,
                                manualPath: null,
                                error: null,
                                metadata: input.metadata,
                                startedAt: now,
                                finishedAt: null,
                                createdAt: now,
                                updatedAt: now,
                            })
                        },
                        catch: (cause) => cause,
                    })
                )
                if (Result.isFailure(inserted)) {
                    if (
                        idempotencyKey !== null &&
                        looksLikeUniqueViolation(inserted.failure)
                    ) {
                        const existing = yield* attemptStore(() =>
                            repository.findByIdempotencyKey(
                                input.claims,
                                input.kind,
                                idempotencyKey
                            )
                        )
                        if (existing !== null) {
                            if (existing.requestHash === input.requestHash) {
                                return { row: existing, replayed: true }
                            }
                            return yield* Effect.fail(
                                g03Error(
                                    'CONFLICT',
                                    409,
                                    'idempotency_conflict',
                                    'Idempotency key was already used for a different volume snapshot request',
                                    {
                                        idempotencyKey: input.idempotencyKey,
                                    }
                                )
                            )
                        }
                    }
                    return yield* Effect.fail(
                        g03Error(
                            'UNAVAILABLE',
                            503,
                            'volume_snapshot_ledger_unavailable',
                            'The volume snapshot operation ledger is unavailable'
                        )
                    )
                }
                return { row: inserted.success, replayed: false }
            })
        }

        private markRunning(
            claims: WorkloadAssertionClaims,
            row: RuntimeVolumeSnapshotOperationRow
        ): Effect.Effect<
            void,
            RuntimeAppG03Error,
            RuntimeAppNativeVolumeSnapshotsRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const repository =
                    yield* RuntimeAppNativeVolumeSnapshotsRepository
                const now = this.now()
                const updated = yield* attemptStore(() =>
                    repository.updateOperation(claims, row.id, {
                        status: 'running',
                        startedAt: row.startedAt,
                        updatedAt: now,
                    })
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        g03Error(
                            'NOT_FOUND',
                            404,
                            'volume_snapshot_not_found',
                            'Volume snapshot operation not found'
                        )
                    )
                }
            })
        }

        private finishOutcome(input: {
            readonly claims: WorkloadAssertionClaims
            readonly action: string
            readonly row: RuntimeVolumeSnapshotOperationRow
            readonly outcome: NativeVolumeSnapshotOutcome
        }): Effect.Effect<
            RuntimeVolumeSnapshotOperationEnvelope,
            RuntimeAppG03Error,
            RuntimeAppNativeVolumeSnapshotsRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const repository =
                    yield* RuntimeAppNativeVolumeSnapshotsRepository
                const now = this.now()
                const row = input.row
                const outcome = input.outcome
                const externalNamespace =
                    outcome.externalNamespace === undefined
                        ? row.externalNamespace
                        : outcome.externalNamespace
                const externalName =
                    outcome.externalName === undefined
                        ? row.externalName
                        : outcome.externalName
                const externalUid =
                    outcome.externalUid === undefined
                        ? row.externalUid
                        : outcome.externalUid
                const artifactRef =
                    outcome.artifactRef === undefined
                        ? row.artifactRef
                        : outcome.artifactRef
                const sizeBytes =
                    typeof outcome.sizeBytes === 'number' &&
                    Number.isInteger(outcome.sizeBytes) &&
                    outcome.sizeBytes >= 0
                        ? outcome.sizeBytes
                        : row.sizeBytes
                const checksum =
                    outcome.checksum === undefined
                        ? row.checksum
                        : outcome.checksum

                let patch: RuntimeVolumeSnapshotOperationPatch
                let auditOutcome: 'allowed' | 'denied' | 'failed'
                let auditReason: string | null
                if (outcome.status === 'refused') {
                    const refusal = outcome.refusal ?? {
                        code: 'volume_snapshot_refused',
                        dependency: null,
                        manualPath: null,
                        message:
                            outcome.message ??
                            'Volume snapshot operation was refused',
                    }
                    const message = sanitizeSnapshotMessage(refusal.message)
                    patch = {
                        status: 'refused',
                        externalNamespace,
                        externalName,
                        externalUid,
                        artifactRef,
                        sizeBytes,
                        checksum,
                        refusalCode: refusal.code,
                        dependency: refusal.dependency,
                        manualPath: refusal.manualPath,
                        error: message,
                        finishedAt: now,
                        updatedAt: now,
                    }
                    auditOutcome = 'denied'
                    auditReason = refusal.code
                } else if (outcome.status === 'failed') {
                    const message = sanitizeSnapshotMessage(
                        outcome.message ?? 'Volume snapshot operation failed'
                    )
                    patch = {
                        status: 'failed',
                        externalNamespace,
                        externalName,
                        externalUid,
                        artifactRef,
                        sizeBytes,
                        checksum,
                        refusalCode: null,
                        dependency: null,
                        manualPath: null,
                        error: message,
                        finishedAt: now,
                        updatedAt: now,
                    }
                    auditOutcome = 'failed'
                    auditReason = 'volume_snapshot_operation_failed'
                } else {
                    patch = {
                        status: outcome.status,
                        externalNamespace,
                        externalName,
                        externalUid,
                        artifactRef,
                        sizeBytes,
                        checksum,
                        refusalCode: null,
                        dependency: null,
                        manualPath: null,
                        error: null,
                        finishedAt: outcome.status === 'ready' ? now : null,
                        updatedAt: now,
                    }
                    auditOutcome = 'allowed'
                    auditReason = null
                }
                const updated = yield* attemptStore(() =>
                    repository.updateOperation(input.claims, row.id, patch)
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        g03Error(
                            'UNAVAILABLE',
                            503,
                            'volume_snapshot_ledger_unavailable',
                            'The volume snapshot operation could not be recorded'
                        )
                    )
                }
                yield* this.audit(input.claims, {
                    action: input.action,
                    resourceId: updated.id,
                    outcome: auditOutcome,
                    reason: auditReason,
                    metadata: {
                        operationId: updated.id,
                        kind: updated.kind,
                        provider: updated.provider,
                        volumeName: updated.volumeName,
                        status: updated.status,
                        ...(updated.refusalCode === null
                            ? {}
                            : { refusalCode: updated.refusalCode }),
                        ...(updated.dependency === null
                            ? {}
                            : { dependency: updated.dependency }),
                        ...(updated.manualPath === null
                            ? {}
                            : { manualPath: updated.manualPath }),
                    },
                })
                return { operation: toOperationDto(updated) }
            })
        }

        private failOperation(input: {
            readonly claims: WorkloadAssertionClaims
            readonly action: string
            readonly row: RuntimeVolumeSnapshotOperationRow
            readonly error: NativeVolumeSnapshotError
        }): Effect.Effect<
            never,
            RuntimeAppG03Error,
            RuntimeAppNativeVolumeSnapshotsRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const repository =
                    yield* RuntimeAppNativeVolumeSnapshotsRepository
                const now = this.now()
                const dependency =
                    typeof input.error.details.dependency === 'string'
                        ? input.error.details.dependency
                        : null
                const manualPath =
                    typeof input.error.details.manualPath === 'string'
                        ? input.error.details.manualPath
                        : null
                const errorMessage = sanitizeSnapshotMessage(input.error.reason)
                yield* attemptStore(() =>
                    repository.updateOperation(input.claims, input.row.id, {
                        status: 'failed',
                        error: errorMessage,
                        dependency,
                        manualPath,
                        refusalCode: null,
                        finishedAt: now,
                        updatedAt: now,
                    })
                ).pipe(Effect.catch(() => Effect.succeed(null)))
                yield* this.audit(input.claims, {
                    action: input.action,
                    resourceId: input.row.id,
                    outcome: 'failed',
                    reason: input.error.code,
                    metadata: {
                        operationId: input.row.id,
                        kind: input.row.kind,
                        provider: input.row.provider,
                        volumeName: input.row.volumeName,
                        errorCode: input.error.code,
                        dependency,
                        manualPath,
                    },
                })
                return yield* Effect.fail(mapNativeError(input.error))
            })
        }

        list(
            claims: WorkloadAssertionClaims,
            query: RuntimeVolumeSnapshotsListQuery
        ): ReturnType<RuntimeAppNativeVolumeSnapshotsServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const parsed =
                    runtimeVolumeSnapshotsListQuerySchema.safeParse(query)
                if (!parsed.success) {
                    return yield* Effect.fail(
                        g03Error(
                            'INVALID_ARGUMENT',
                            400,
                            'invalid_query',
                            'Volume snapshot list query is invalid'
                        )
                    )
                }
                const repository =
                    yield* RuntimeAppNativeVolumeSnapshotsRepository
                let cursor: { createdAt: Date; id: string } | null = null
                if (parsed.data.cursor !== undefined) {
                    const decoded = decodeVolumeSnapshotCursor(
                        parsed.data.cursor,
                        claims
                    )
                    if (decoded === null) {
                        return yield* Effect.fail(
                            g03Error(
                                'INVALID_ARGUMENT',
                                400,
                                'invalid_cursor',
                                'Volume snapshot list cursor is invalid'
                            )
                        )
                    }
                    cursor = { createdAt: decoded.createdAt, id: decoded.id }
                }
                const limit = parsed.data.limit
                const rows = yield* attemptStore(() =>
                    repository.listOperations(claims, {
                        limit: limit + 1,
                        cursor,
                        ...(parsed.data.volumeName === undefined
                            ? {}
                            : { volumeName: parsed.data.volumeName }),
                        ...(parsed.data.provider === undefined
                            ? {}
                            : { provider: parsed.data.provider }),
                        ...(parsed.data.status === undefined
                            ? {}
                            : { status: parsed.data.status }),
                    })
                )
                const hasMore = rows.length > limit
                const page = hasMore ? rows.slice(0, limit) : rows
                const last = page[page.length - 1]
                const nextCursor =
                    hasMore && last !== undefined
                        ? encodeVolumeSnapshotCursor({
                              createdAt: last.createdAt,
                              id: last.id,
                              claims,
                          })
                        : null
                return {
                    operations: page.map(toOperationDto),
                    nextCursor,
                    generatedAt: this.now().toISOString(),
                }
            })
        }

        backupOperation(
            claims: WorkloadAssertionClaims,
            input: {
                readonly volumeName: string
                readonly provider: NativeVolumeSnapshotProvider
                readonly snapshotClass?: string | undefined
            },
            idempotencyKey?: string
        ): ReturnType<
            RuntimeAppNativeVolumeSnapshotsServiceShape['backupOperation']
        > {
            return Effect.gen({ self: this }, function* () {
                const action = 'volume_snapshot.backup'
                const parsed =
                    runtimeVolumeSnapshotBackupInputSchema.safeParse(input)
                if (!parsed.success) {
                    const error = g03Error(
                        'INVALID_ARGUMENT',
                        400,
                        'invalid_backup_input',
                        'Volume backup request is invalid'
                    )
                    yield* this.auditFailure(claims, action, error, {
                        kind: 'backup',
                    })
                    return yield* Effect.fail(error)
                }
                const keyResult =
                    normalizeSnapshotIdempotencyKey(idempotencyKey)
                if (!keyResult.ok) {
                    const error = g03Error(
                        'INVALID_ARGUMENT',
                        400,
                        keyResult.reason,
                        keyResult.message
                    )
                    yield* this.auditFailure(claims, action, error, {
                        kind: 'backup',
                    })
                    return yield* Effect.fail(error)
                }
                yield* this.resolveOwnVolume(
                    claims,
                    parsed.data.volumeName
                ).pipe(Effect.mapError((error) => error))
                const requestHash = snapshotRequestHashOf({
                    kind: 'backup',
                    provider: parsed.data.provider,
                    volumeName: parsed.data.volumeName,
                    snapshotClass: parsed.data.snapshotClass ?? null,
                })
                const begun = yield* this.beginOperation({
                    claims,
                    kind: 'backup',
                    provider: parsed.data.provider,
                    volumeName: parsed.data.volumeName,
                    snapshotClass: parsed.data.snapshotClass ?? null,
                    restoreTargetVolume: null,
                    idempotencyKey: keyResult.key,
                    requestHash,
                    metadata: {
                        requestedSnapshotClass:
                            parsed.data.snapshotClass ?? null,
                    },
                })
                if (begun.replayed) {
                    yield* this.audit(claims, {
                        action,
                        resourceId: begun.row.id,
                        outcome: 'allowed',
                        reason: null,
                        metadata: {
                            operationId: begun.row.id,
                            kind: 'backup',
                            provider: begun.row.provider,
                            volumeName: begun.row.volumeName,
                            status: begun.row.status,
                            idempotentReplay: true,
                        },
                    })
                    return { operation: toOperationDto(begun.row) }
                }
                yield* this.markRunning(claims, begun.row)
                let outcome: NativeVolumeSnapshotOutcome
                if (parsed.data.provider === 'kubernetes') {
                    const adapter = yield* KubernetesVolumeSnapshotAdapter
                    const adapterInput: KubernetesSnapshotBackupInput = {
                        claims,
                        volumeName: parsed.data.volumeName,
                        ...(parsed.data.snapshotClass === undefined
                            ? {}
                            : { snapshotClass: parsed.data.snapshotClass }),
                        ...(keyResult.key === null
                            ? {}
                            : { idempotencyKey: keyResult.key }),
                    }
                    const result = yield* Effect.result(
                        adapter.backup(adapterInput)
                    )
                    if (Result.isFailure(result)) {
                        return yield* this.failOperation({
                            claims,
                            action,
                            row: begun.row,
                            error: result.failure,
                        })
                    }
                    outcome = result.success
                } else {
                    const adapter = yield* NomadVolumeSnapshotAdapter
                    const adapterInput: NomadSnapshotBackupInput = {
                        claims,
                        volumeName: parsed.data.volumeName,
                        ...(parsed.data.snapshotClass === undefined
                            ? {}
                            : { snapshotClass: parsed.data.snapshotClass }),
                        ...(keyResult.key === null
                            ? {}
                            : { idempotencyKey: keyResult.key }),
                    }
                    const result = yield* Effect.result(
                        adapter.backup(adapterInput)
                    )
                    if (Result.isFailure(result)) {
                        return yield* this.failOperation({
                            claims,
                            action,
                            row: begun.row,
                            error: result.failure,
                        })
                    }
                    outcome = result.success
                }
                return yield* this.finishOutcome({
                    claims,
                    action,
                    row: begun.row,
                    outcome,
                })
            })
        }

        restoreOperation(
            claims: WorkloadAssertionClaims,
            operationId: string,
            input: {
                readonly confirm: boolean
                readonly targetVolumeName?: string | undefined
            },
            idempotencyKey?: string
        ): ReturnType<
            RuntimeAppNativeVolumeSnapshotsServiceShape['restoreOperation']
        > {
            return Effect.gen({ self: this }, function* () {
                const action = 'volume_snapshot.restore'
                const parsed =
                    runtimeVolumeSnapshotRestoreInputSchema.safeParse(input)
                if (!parsed.success) {
                    const error = g03Error(
                        'INVALID_ARGUMENT',
                        400,
                        !input.confirm
                            ? 'confirmation_required'
                            : 'invalid_restore_input',
                        'Volume restore requires confirm: true'
                    )
                    yield* this.auditFailure(claims, action, error, {
                        operationId,
                        kind: 'restore',
                    })
                    return yield* Effect.fail(error)
                }
                const keyResult =
                    normalizeSnapshotIdempotencyKey(idempotencyKey)
                if (!keyResult.ok) {
                    const error = g03Error(
                        'INVALID_ARGUMENT',
                        400,
                        keyResult.reason,
                        keyResult.message
                    )
                    yield* this.auditFailure(claims, action, error, {
                        operationId,
                        kind: 'restore',
                    })
                    return yield* Effect.fail(error)
                }
                const repository =
                    yield* RuntimeAppNativeVolumeSnapshotsRepository
                const backup = isUuid(operationId)
                    ? yield* attemptStore(() =>
                          repository.findOperation(claims, operationId)
                      )
                    : null
                if (backup === null) {
                    const error = g03Error(
                        'NOT_FOUND',
                        404,
                        'volume_snapshot_not_found',
                        'Volume snapshot operation not found'
                    )
                    yield* this.auditFailure(claims, action, error, {
                        operationId,
                        kind: 'restore',
                    })
                    return yield* Effect.fail(error)
                }
                if (backup.kind !== 'backup') {
                    const error = g03Error(
                        'FAILED_PRECONDITION',
                        412,
                        'volume_snapshot_not_restorable',
                        'Only backup volume snapshot operations can be restored'
                    )
                    yield* this.auditFailure(claims, action, error, {
                        operationId,
                        kind: 'restore',
                    })
                    return yield* Effect.fail(error)
                }
                if (backup.status !== 'ready' || backup.externalName === null) {
                    const error = g03Error(
                        'FAILED_PRECONDITION',
                        412,
                        'volume_snapshot_not_ready',
                        'The backup snapshot is not ready to restore'
                    )
                    yield* this.auditFailure(claims, action, error, {
                        operationId,
                        kind: 'restore',
                    })
                    return yield* Effect.fail(error)
                }
                const targetVolumeName =
                    parsed.data.targetVolumeName ?? backup.volumeName
                const binding = yield* this.resolveOwnVolume(
                    claims,
                    targetVolumeName
                )
                if (binding.volumeName !== backup.volumeName) {
                    const error = g03Error(
                        'FAILED_PRECONDITION',
                        412,
                        'volume_snapshot_volume_mismatch',
                        'The backup snapshot belongs to a different volume than the restore target'
                    )
                    yield* this.auditFailure(claims, action, error, {
                        operationId,
                        kind: 'restore',
                    })
                    return yield* Effect.fail(error)
                }
                const requestHash = snapshotRequestHashOf({
                    kind: 'restore',
                    provider: backup.provider,
                    volumeName: backup.volumeName,
                    snapshotClass: backup.snapshotClass,
                    targetVolumeName,
                    snapshotRef: backup.externalName,
                    sourceOperationId: backup.id,
                })
                const begun = yield* this.beginOperation({
                    claims,
                    kind: 'restore',
                    provider: backup.provider,
                    volumeName: backup.volumeName,
                    snapshotClass: backup.snapshotClass,
                    restoreTargetVolume: targetVolumeName,
                    idempotencyKey: keyResult.key,
                    requestHash,
                    metadata: {
                        sourceOperationId: backup.id,
                        sourceExternalName: backup.externalName,
                        targetVolumeName,
                    },
                })
                if (begun.replayed) {
                    yield* this.audit(claims, {
                        action,
                        resourceId: begun.row.id,
                        outcome: 'allowed',
                        reason: null,
                        metadata: {
                            operationId: begun.row.id,
                            kind: 'restore',
                            provider: begun.row.provider,
                            volumeName: begun.row.volumeName,
                            status: begun.row.status,
                            idempotentReplay: true,
                        },
                    })
                    return { operation: toOperationDto(begun.row) }
                }
                yield* this.markRunning(claims, begun.row)
                let outcome: NativeVolumeSnapshotOutcome
                if (backup.provider === 'kubernetes') {
                    const adapter = yield* KubernetesVolumeSnapshotAdapter
                    const adapterInput: KubernetesSnapshotRestoreInput = {
                        claims,
                        volumeName: backup.volumeName,
                        snapshotClass: backup.snapshotClass,
                        snapshotRef: backup.externalName,
                        targetVolumeName,
                        confirm: true,
                    }
                    const result = yield* Effect.result(
                        adapter.restore(adapterInput)
                    )
                    if (Result.isFailure(result)) {
                        return yield* this.failOperation({
                            claims,
                            action,
                            row: begun.row,
                            error: result.failure,
                        })
                    }
                    outcome = result.success
                } else {
                    const adapter = yield* NomadVolumeSnapshotAdapter
                    const adapterInput: NomadSnapshotRestoreInput = {
                        claims,
                        volumeName: backup.volumeName,
                        snapshotClass: backup.snapshotClass,
                        snapshotRef: backup.externalName,
                        targetVolumeName,
                        confirm: true,
                    }
                    const result = yield* Effect.result(
                        adapter.restore(adapterInput)
                    )
                    if (Result.isFailure(result)) {
                        return yield* this.failOperation({
                            claims,
                            action,
                            row: begun.row,
                            error: result.failure,
                        })
                    }
                    outcome = result.success
                }
                return yield* this.finishOutcome({
                    claims,
                    action,
                    row: begun.row,
                    outcome,
                })
            })
        }

        private deleteOutcome(
            operation: RuntimeVolumeSnapshotOperation
        ): Effect.Effect<RuntimeVolumeSnapshotDelete, RuntimeAppG03Error> {
            if (operation.status === 'refused') {
                const reason =
                    operation.refusal?.code ?? 'volume_snapshot_delete_refused'
                return Effect.fail(
                    g03Error(
                        'FAILED_PRECONDITION',
                        412,
                        reason,
                        operation.refusal?.message ??
                            operation.error ??
                            'Volume snapshot delete was refused',
                        {
                            dependency: operation.refusal?.dependency ?? null,
                            manualPath: operation.refusal?.manualPath ?? null,
                            reason,
                        }
                    )
                )
            }
            if (operation.status === 'failed') {
                return Effect.fail(
                    g03Error(
                        'UNAVAILABLE',
                        503,
                        'volume_snapshot_delete_failed',
                        operation.error ?? 'Volume snapshot delete failed',
                        {
                            dependency: null,
                            manualPath: null,
                            reason: 'volume_snapshot_delete_failed',
                        }
                    )
                )
            }
            return Effect.succeed({ deleted: true as const, operation })
        }

        deleteOperation(
            claims: WorkloadAssertionClaims,
            operationId: string,
            idempotencyKey?: string
        ): ReturnType<
            RuntimeAppNativeVolumeSnapshotsServiceShape['deleteOperation']
        > {
            return Effect.gen({ self: this }, function* () {
                const action = 'volume_snapshot.delete'
                const keyResult =
                    normalizeSnapshotIdempotencyKey(idempotencyKey)
                if (!keyResult.ok) {
                    const error = g03Error(
                        'INVALID_ARGUMENT',
                        400,
                        keyResult.reason,
                        keyResult.message
                    )
                    yield* this.auditFailure(claims, action, error, {
                        operationId,
                        kind: 'delete',
                    })
                    return yield* Effect.fail(error)
                }
                const repository =
                    yield* RuntimeAppNativeVolumeSnapshotsRepository
                const source = isUuid(operationId)
                    ? yield* attemptStore(() =>
                          repository.findOperation(claims, operationId)
                      )
                    : null
                if (source === null) {
                    const error = g03Error(
                        'NOT_FOUND',
                        404,
                        'volume_snapshot_not_found',
                        'Volume snapshot operation not found'
                    )
                    yield* this.auditFailure(claims, action, error, {
                        operationId,
                        kind: 'delete',
                    })
                    return yield* Effect.fail(error)
                }
                if (source.kind !== 'backup') {
                    const error = g03Error(
                        'FAILED_PRECONDITION',
                        412,
                        'volume_snapshot_not_deletable',
                        'Only backup volume snapshot operations can be deleted'
                    )
                    yield* this.auditFailure(claims, action, error, {
                        operationId,
                        kind: 'delete',
                    })
                    return yield* Effect.fail(error)
                }
                if (source.externalName === null) {
                    const error = g03Error(
                        'FAILED_PRECONDITION',
                        412,
                        'volume_snapshot_external_missing',
                        'The backup operation has no external snapshot reference to delete'
                    )
                    yield* this.auditFailure(claims, action, error, {
                        operationId,
                        kind: 'delete',
                    })
                    return yield* Effect.fail(error)
                }
                const requestHash = snapshotRequestHashOf({
                    kind: 'delete',
                    provider: source.provider,
                    volumeName: source.volumeName,
                    snapshotClass: source.snapshotClass,
                    snapshotRef: source.externalName,
                    sourceOperationId: source.id,
                })
                const begun = yield* this.beginOperation({
                    claims,
                    kind: 'delete',
                    provider: source.provider,
                    volumeName: source.volumeName,
                    snapshotClass: source.snapshotClass,
                    restoreTargetVolume: null,
                    idempotencyKey: keyResult.key,
                    requestHash,
                    metadata: {
                        sourceOperationId: source.id,
                        sourceExternalName: source.externalName,
                        sourceExternalUid: source.externalUid,
                    },
                    initial: {
                        externalNamespace: source.externalNamespace,
                        externalName: source.externalName,
                        externalUid: source.externalUid,
                        artifactRef: source.artifactRef,
                        checksum: source.checksum,
                    },
                })
                if (begun.replayed) {
                    yield* this.audit(claims, {
                        action,
                        resourceId: begun.row.id,
                        outcome: 'allowed',
                        reason: null,
                        metadata: {
                            operationId: begun.row.id,
                            kind: 'delete',
                            provider: begun.row.provider,
                            volumeName: begun.row.volumeName,
                            status: begun.row.status,
                            idempotentReplay: true,
                        },
                    })
                    return yield* this.deleteOutcome(toOperationDto(begun.row))
                }
                yield* this.markRunning(claims, begun.row)
                let outcome: NativeVolumeSnapshotOutcome
                if (source.provider === 'kubernetes') {
                    const adapter = yield* KubernetesVolumeSnapshotAdapter
                    const adapterInput: KubernetesSnapshotDeleteInput = {
                        claims,
                        volumeName: source.volumeName,
                        snapshotRef: source.externalName,
                        ...(source.externalUid === null
                            ? {}
                            : { externalUid: source.externalUid }),
                        ...(source.externalNamespace === null
                            ? {}
                            : { externalNamespace: source.externalNamespace }),
                    }
                    const result = yield* Effect.result(
                        adapter.delete(adapterInput)
                    )
                    if (Result.isFailure(result)) {
                        return yield* this.failOperation({
                            claims,
                            action,
                            row: begun.row,
                            error: result.failure,
                        })
                    }
                    outcome = result.success
                } else {
                    const adapter = yield* NomadVolumeSnapshotAdapter
                    const adapterInput: NomadSnapshotDeleteInput = {
                        claims,
                        volumeName: source.volumeName,
                        snapshotRef: source.externalName,
                        ...(source.externalUid === null
                            ? {}
                            : { externalUid: source.externalUid }),
                        ...(source.externalNamespace === null
                            ? {}
                            : { externalNamespace: source.externalNamespace }),
                    }
                    const result = yield* Effect.result(
                        adapter.delete(adapterInput)
                    )
                    if (Result.isFailure(result)) {
                        return yield* this.failOperation({
                            claims,
                            action,
                            row: begun.row,
                            error: result.failure,
                        })
                    }
                    outcome = result.success
                }
                const finished = yield* this.finishOutcome({
                    claims,
                    action,
                    row: begun.row,
                    outcome,
                })
                return yield* this.deleteOutcome(finished.operation)
            })
        }

        private resolveBackupForPort(
            input: NativeVolumeSnapshotRequest,
            kind: 'restore' | 'delete'
        ): Effect.Effect<
            RuntimeVolumeSnapshotOperationRow,
            RuntimeAppG03Error,
            RuntimeAppNativeVolumeSnapshotsRepository
        > {
            return Effect.gen(function* () {
                const snapshotRef = (input.snapshotRef ?? '').trim()
                if (snapshotRef === '') {
                    return yield* Effect.fail(
                        g03Error(
                            'INVALID_ARGUMENT',
                            400,
                            'snapshot_ref_required',
                            'snapshotRef is required'
                        )
                    )
                }
                const repository =
                    yield* RuntimeAppNativeVolumeSnapshotsRepository
                let row: RuntimeVolumeSnapshotOperationRow | null
                if (isUuid(snapshotRef)) {
                    row = yield* attemptStore(() =>
                        repository.findOperation(input.claims, snapshotRef)
                    )
                } else {
                    row = yield* attemptStore(() =>
                        repository.findReadyBackupByExternalName({
                            claims: input.claims,
                            provider: input.provider,
                            volumeName: input.volumeName,
                            externalName: snapshotRef,
                        })
                    )
                }
                if (row === null) {
                    return yield* Effect.fail(
                        g03Error(
                            'NOT_FOUND',
                            404,
                            'volume_snapshot_not_found',
                            'Volume snapshot operation not found'
                        )
                    )
                }
                if (row.kind !== 'backup') {
                    return yield* Effect.fail(
                        g03Error(
                            'FAILED_PRECONDITION',
                            412,
                            kind === 'restore'
                                ? 'volume_snapshot_not_restorable'
                                : 'volume_snapshot_not_deletable',
                            'Only backup volume snapshot operations can be used here'
                        )
                    )
                }
                if (row.provider !== input.provider) {
                    return yield* Effect.fail(
                        g03Error(
                            'INVALID_ARGUMENT',
                            400,
                            'provider_mismatch',
                            'The snapshot provider does not match the operation provider'
                        )
                    )
                }
                if (input.volumeName !== row.volumeName) {
                    return yield* Effect.fail(
                        g03Error(
                            'NOT_FOUND',
                            404,
                            'volume_not_found',
                            'Storage volume not found for this workload'
                        )
                    )
                }
                return row
            })
        }

        backup(
            input: NativeVolumeSnapshotRequest
        ): ReturnType<RuntimeAppNativeVolumeSnapshotsServiceShape['backup']> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* this.backupOperation(
                    input.claims,
                    {
                        volumeName: input.volumeName,
                        provider: input.provider,
                        ...(input.snapshotClass === undefined
                            ? {}
                            : { snapshotClass: input.snapshotClass }),
                    },
                    input.idempotencyKey
                )
                return outcomeOfOperation(result.operation)
            })
        }

        restore(
            input: NativeVolumeSnapshotRequest
        ): ReturnType<RuntimeAppNativeVolumeSnapshotsServiceShape['restore']> {
            return Effect.gen({ self: this }, function* () {
                if (input.confirm !== true) {
                    return yield* Effect.fail(
                        g03Error(
                            'INVALID_ARGUMENT',
                            400,
                            'confirmation_required',
                            'Volume restore requires confirm: true'
                        )
                    )
                }
                const backup = yield* this.resolveBackupForPort(
                    input,
                    'restore'
                )
                const result = yield* this.restoreOperation(
                    input.claims,
                    backup.id,
                    {
                        confirm: true,
                        ...(input.targetVolumeName === undefined
                            ? {}
                            : { targetVolumeName: input.targetVolumeName }),
                    },
                    input.idempotencyKey
                )
                return outcomeOfOperation(result.operation)
            })
        }

        delete(
            input: NativeVolumeSnapshotRequest
        ): ReturnType<RuntimeAppNativeVolumeSnapshotsServiceShape['delete']> {
            return Effect.gen({ self: this }, function* () {
                const backup = yield* this.resolveBackupForPort(input, 'delete')
                const result = yield* this.deleteOperation(
                    input.claims,
                    backup.id,
                    input.idempotencyKey
                )
                return outcomeOfOperation(result.operation)
            })
        }
    }
}
