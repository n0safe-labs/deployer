import { randomUUID } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type {
    RuntimeVolumeBackup,
    RuntimeVolumeBackupCreate,
    RuntimeVolumeBackupCreateInput,
    RuntimeVolumeBackupDelete,
    RuntimeVolumeBackupDestination,
    RuntimeVolumeBackupDrill,
    RuntimeVolumeBackupList,
    RuntimeVolumeBackupListQuery,
    RuntimeVolumeBackupProvider,
    RuntimeVolumeBackupRestore,
    RuntimeVolumeBackupRestoreInput,
    RuntimeVolumeBackupRunKind,
    RuntimeVolumeBackupRunStatus,
} from '@deployer/runtime-app-contracts/modules/volume-backups/index'
import type {
    RuntimeAppVolumeBackupInsert,
    RuntimeAppVolumeBackupRow,
    RuntimeAppVolumeBackupRunInsert,
    RuntimeAppVolumeBackupRunRow,
} from '@deployer/schema/global/runtime/runtime-app-volume-backups'

import { RuntimeAppG03Error } from './runtime-app.g03.errors'
import { RuntimeAppG03Repository } from './runtime-app.g03.repository'
import {
    resolveWorkloadStorageBinding,
    type ResolvedStorageBinding,
    type WorkloadStorageSource,
} from './runtime-app.g03.rules'
import {
    NativeVolumeSnapshotError,
    NativeVolumeSnapshotPort,
} from './runtime-app.native-volume-snapshots.port'
import type {
    RuntimeAppNativeVolumeSnapshotsService,
    RuntimeNativeVolumeSnapshotRequirements,
} from './runtime-app.native-volume-snapshots.service'
import {
    RuntimeAppVolumeBackupsRepository,
    type RuntimeAppVolumeBackupAuditEvent,
    type RuntimeAppVolumeBackupsRepositoryShape,
    recordRuntimeAppVolumeBackupAudit,
} from './runtime-app.volume-backups.repository'
import {
    RuntimeVolumeBackupStorePort,
    RuntimeVolumeBackupStatePort,
    type RuntimeVolumeBackupStoreShape,
    type VolumeBackupArtifactRef,
    type VolumeBackupStoreCreateResult,
    type VolumeBackupStoreDrillResult,
} from './runtime-app.volume-backups.ports'
import {
    backupConflict,
    backupForbidden,
    backupNotFound,
    backupPrecondition,
    backupQuotaExceeded,
    backupUnavailable,
    invalidBackupArgument,
} from './runtime-app.volume-backups.errors'
import {
    DRILL_TARGET_MANUAL_PATH,
    NATIVE_SNAPSHOT_MANUAL_PATH,
    RUNTIME_VOLUME_BACKUP_QUOTA_PER_VOLUME,
    VOLUME_BACKUP_PROVIDERS,
    VOLUME_BACKUP_STORE_MANUAL_PATH,
    VOLUME_SOURCE_MANUAL_PATH,
    VOLUME_STATE_MANUAL_PATH,
    backupRowScopeMatches,
    decodeVolumeBackupCursor,
    encodeVolumeBackupCursor,
    isVolumeBackupUuid,
    manifestWithMetadata,
    runResultOf,
    safeAuditMetadata,
    safeBackupErrorText,
    toVolumeBackupRunView,
    toVolumeBackupView,
    validateBackupCreateInput,
    validateBackupIdempotencyKey,
    validateVolumeBackupId,
    validateVolumeBackupName,
    volumeBackupRequestHash,
} from './runtime-app.volume-backups.rules'

export type RuntimeAppVolumeBackupsServiceOptions = {
    readonly now?: () => Date
}

export type RuntimeVolumeBackupMutationOptions = {
    readonly idempotencyKey?: string | null
}

type VolumeBackupsSources =
    RuntimeAppG03Repository | RuntimeAppVolumeBackupsRepository
type VolumeBackupsNativeSnapshot =
    | NativeVolumeSnapshotPort
    | RuntimeAppNativeVolumeSnapshotsService
    | RuntimeNativeVolumeSnapshotRequirements
type VolumeBackupsArtifacts = RuntimeVolumeBackupStorePort

export type RuntimeAppVolumeBackupsServiceShape = {
    readonly list: (
        claims: WorkloadAssertionClaims,
        query: RuntimeVolumeBackupListQuery
    ) => Effect.Effect<
        RuntimeVolumeBackupList,
        RuntimeAppG03Error,
        VolumeBackupsSources
    >
    readonly get: (
        claims: WorkloadAssertionClaims,
        backupId: string
    ) => Effect.Effect<
        RuntimeVolumeBackup,
        RuntimeAppG03Error,
        VolumeBackupsSources
    >
    readonly create: (
        claims: WorkloadAssertionClaims,
        input: RuntimeVolumeBackupCreateInput,
        options?: RuntimeVolumeBackupMutationOptions
    ) => Effect.Effect<
        RuntimeVolumeBackupCreate,
        RuntimeAppG03Error,
        | VolumeBackupsSources
        | VolumeBackupsNativeSnapshot
        | VolumeBackupsArtifacts
    >
    readonly restore: (
        claims: WorkloadAssertionClaims,
        backupId: string,
        input: RuntimeVolumeBackupRestoreInput,
        options?: RuntimeVolumeBackupMutationOptions
    ) => Effect.Effect<
        RuntimeVolumeBackupRestore,
        RuntimeAppG03Error,
        | VolumeBackupsSources
        | VolumeBackupsNativeSnapshot
        | VolumeBackupsArtifacts
        | RuntimeVolumeBackupStatePort
    >
    readonly drill: (
        claims: WorkloadAssertionClaims,
        backupId: string,
        options?: RuntimeVolumeBackupMutationOptions
    ) => Effect.Effect<
        RuntimeVolumeBackupDrill,
        RuntimeAppG03Error,
        VolumeBackupsSources | VolumeBackupsArtifacts
    >
    readonly delete: (
        claims: WorkloadAssertionClaims,
        backupId: string,
        options?: RuntimeVolumeBackupMutationOptions
    ) => Effect.Effect<
        RuntimeVolumeBackupDelete,
        RuntimeAppG03Error,
        | VolumeBackupsSources
        | VolumeBackupsNativeSnapshot
        | VolumeBackupsArtifacts
    >
}

function attemptStore<T>(
    fn: () => Promise<T>,
    reason = 'volume_backup_store_unavailable'
): Effect.Effect<T, RuntimeAppG03Error> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof RuntimeAppG03Error
                ? cause
                : backupUnavailable(
                      reason,
                      'The runtime app volume backup store is unavailable',
                      {
                          dependency: 'volume-backup-store',
                          manualPath: VOLUME_BACKUP_STORE_MANUAL_PATH,
                      }
                  ),
    })
}

function artifactRefOf(
    row: RuntimeAppVolumeBackupRow
): VolumeBackupArtifactRef {
    return {
        backupId: row.id,
        volumeName: row.volumeName,
        provider: row.provider,
        destination: row.destination,
        compression: row.compression,
        storageLocation: row.storageLocation,
        credentialRef: row.credentialRef,
        checksum: row.checksum,
        manifest: row.manifest ?? {},
    }
}

function isBackupProvider(
    value: unknown
): value is RuntimeVolumeBackupProvider {
    return (
        typeof value === 'string' &&
        (VOLUME_BACKUP_PROVIDERS as readonly string[]).includes(value)
    )
}

function nativeProviderOf(provider: unknown): 'kubernetes' | 'nomad' | null {
    if (!isBackupProvider(provider)) return null
    return provider === 'kubernetes' || provider === 'nomad' ? provider : null
}

function nativeSnapshotRefOf(manifest: Record<string, unknown>): string {
    const operationId = manifest.operationId
    if (
        typeof operationId === 'string' &&
        isVolumeBackupUuid(operationId.trim())
    ) {
        return operationId.trim()
    }
    const externalName = manifest.externalName
    return typeof externalName === 'string' ? externalName.trim() : ''
}

function auditOf(
    repository: Pick<RuntimeAppVolumeBackupsRepositoryShape, 'recordAudit'>,
    claims: WorkloadAssertionClaims,
    input: {
        readonly action: string
        readonly resourceId: string | null
        readonly outcome: 'allowed' | 'denied' | 'failed'
        readonly reason?: string | null
        readonly metadata?: Record<string, unknown>
        readonly createdAt: Date
    }
): Effect.Effect<void, never> {
    const event: RuntimeAppVolumeBackupAuditEvent = {
        claims,
        action: input.action,
        resourceType: 'volume_backup',
        resourceId: input.resourceId,
        outcome: input.outcome,
        reason: input.reason ?? null,
        metadata: safeAuditMetadata(input.metadata ?? {}),
        createdAt: input.createdAt,
    }
    return recordRuntimeAppVolumeBackupAudit(repository, event)
}

function outcomeFor(error: RuntimeAppG03Error): 'denied' | 'failed' {
    if (
        error.code === 'FAILED_PRECONDITION' ||
        error.code === 'RESOURCE_EXHAUSTED' ||
        error.code === 'PERMISSION_DENIED' ||
        error.code === 'CONFLICT'
    ) {
        return 'denied'
    }
    return 'failed'
}

function runStatusFor(error: RuntimeAppG03Error): RuntimeVolumeBackupRunStatus {
    if (
        error.code === 'FAILED_PRECONDITION' ||
        error.code === 'RESOURCE_EXHAUSTED' ||
        error.code === 'PERMISSION_DENIED' ||
        error.code === 'CONFLICT'
    ) {
        return 'refused'
    }
    return 'failed'
}

function mapNativeError(
    cause: unknown,
    provider: 'kubernetes' | 'nomad'
): RuntimeAppG03Error {
    const dependency =
        provider === 'kubernetes'
            ? 'k8s-volume-snapshot'
            : 'nomad-volume-snapshot'
    if (cause instanceof RuntimeAppG03Error) return cause
    const record =
        typeof cause === 'object' && cause !== null
            ? (cause as Record<string, unknown>)
            : {}
    const reason =
        cause instanceof NativeVolumeSnapshotError
            ? cause.reason
            : typeof record.reason === 'string'
              ? record.reason
              : typeof record.message === 'string'
                ? record.message
                : 'volume_snapshot_failed'
    const code =
        cause instanceof NativeVolumeSnapshotError
            ? cause.code
            : typeof record.code === 'string'
              ? record.code
              : 'volume_snapshot_failed'
    const statusCode =
        cause instanceof NativeVolumeSnapshotError
            ? cause.statusCode
            : typeof record.statusCode === 'number'
              ? record.statusCode
              : 503
    const details =
        cause instanceof NativeVolumeSnapshotError
            ? cause.details
            : typeof record.details === 'object' && record.details !== null
              ? (record.details as Record<string, unknown>)
              : {}
    if (statusCode === 409 || code === 'CONFLICT') {
        return backupConflict(reason, reason, { ...details, dependency })
    }
    if (statusCode === 404 || code === 'NOT_FOUND') {
        return backupNotFound(reason, reason)
    }
    if (statusCode === 403 || code === 'PERMISSION_DENIED') {
        return backupForbidden(reason, reason)
    }
    if (
        statusCode === 412 ||
        code === 'FAILED_PRECONDITION' ||
        code === 'refused' ||
        code === 'volume_backup_store_unavailable'
    ) {
        return backupPrecondition(code, reason, {
            dependency,
            manualPath: NATIVE_SNAPSHOT_MANUAL_PATH,
            ...details,
        })
    }
    return backupUnavailable(reason, reason, {
        dependency,
        manualPath: NATIVE_SNAPSHOT_MANUAL_PATH,
        ...details,
    })
}

function nativeRefusalError(
    refusal: {
        readonly code: string
        readonly dependency: string | null
        readonly manualPath: string | null
        readonly message: string
    } | null,
    fallback: string,
    provider: 'kubernetes' | 'nomad'
): RuntimeAppG03Error {
    const dependency =
        refusal?.dependency ??
        (provider === 'kubernetes'
            ? 'k8s-volume-snapshot'
            : 'nomad-volume-snapshot')
    return backupPrecondition(
        refusal?.code ?? 'volume_backup_store_unavailable',
        refusal?.message ?? fallback,
        {
            dependency,
            manualPath: refusal?.manualPath ?? NATIVE_SNAPSHOT_MANUAL_PATH,
        }
    )
}

function buildBackupInsert(
    claims: WorkloadAssertionClaims,
    id: string,
    input: {
        readonly volumeName: string
        readonly provider: RuntimeVolumeBackupProvider
        readonly destination: RuntimeVolumeBackupDestination
        readonly compression: 'none' | 'gzip' | 'zstd'
    },
    now: Date
): RuntimeAppVolumeBackupInsert & { readonly id: string } {
    return {
        id,
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        volumeName: input.volumeName,
        provider: input.provider,
        destination: input.destination,
        status: 'running',
        sizeBytes: 0,
        checksum: null,
        compression: input.compression,
        storageLocation: `pending:${id}`,
        credentialRef: null,
        manifest: {},
        error: null,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
    }
}

function buildRunInsert(input: {
    readonly id: string
    readonly backupId: string | null
    readonly claims: WorkloadAssertionClaims
    readonly volumeName: string
    readonly kind: RuntimeVolumeBackupRunKind
    readonly provider?: RuntimeVolumeBackupProvider | null
    readonly destination?: RuntimeVolumeBackupDestination | null
    readonly checksum?: string | null
    readonly idempotencyKey: string | null
    readonly requestHash: string
    readonly now: Date
}): RuntimeAppVolumeBackupRunInsert & { readonly id: string } {
    return {
        id: input.id,
        backupId: input.backupId,
        organizationId: input.claims.organizationId,
        projectId: input.claims.projectId,
        environmentId: input.claims.environmentId,
        environment: input.claims.environment,
        serviceId: input.claims.serviceId,
        deploymentId: input.claims.deploymentId,
        workloadId: input.claims.sub,
        volumeName: input.volumeName,
        kind: input.kind,
        status: 'running',
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        provider: input.provider ?? null,
        destination: input.destination ?? null,
        checksum: input.checksum ?? null,
        error: null,
        detail: {},
        startedAt: input.now,
        finishedAt: null,
        createdAt: input.now,
    }
}

function idempotencyAuditMetadata(
    kind: RuntimeVolumeBackupRunKind,
    keyPresent: boolean,
    extra: Record<string, unknown> = {}
): Record<string, unknown> {
    return {
        kind,
        idempotencyKeyPresent: keyPresent,
        ...extra,
    }
}

function checkIdempotentReplay<T>(input: {
    readonly repository: RuntimeAppVolumeBackupsRepositoryShape
    readonly claims: WorkloadAssertionClaims
    readonly kind: RuntimeVolumeBackupRunKind
    readonly key: string | null
    readonly requestHash: string
    readonly action: string
    readonly resourceId: string | null
    readonly auditMetadata: Record<string, unknown>
    readonly now: Date
}): Effect.Effect<
    { readonly kind: 'none' } | { readonly kind: 'replay'; readonly result: T },
    RuntimeAppG03Error
> {
    if (input.key === null) return Effect.succeed({ kind: 'none' as const })
    return Effect.gen(function* () {
        const existing = yield* attemptStore(() =>
            input.repository.findRunByIdempotency({
                claims: input.claims,
                kind: input.kind,
                idempotencyKey: input.key as string,
            })
        )
        if (existing === null) return { kind: 'none' as const }
        if (existing.requestHash !== input.requestHash) {
            yield* auditOf(input.repository, input.claims, {
                action: input.action,
                resourceId: input.resourceId,
                outcome: 'denied',
                reason: 'idempotency_conflict',
                metadata: idempotencyAuditMetadata(
                    input.kind,
                    true,
                    input.auditMetadata
                ),
                createdAt: input.now,
            })
            return yield* Effect.fail(
                backupConflict(
                    'idempotency_conflict',
                    'Idempotency key was already used with a different request',
                    { kind: input.kind }
                )
            )
        }
        if (existing.status === 'succeeded') {
            const stored = runResultOf(existing)
            if (stored !== undefined) {
                return {
                    kind: 'replay' as const,
                    result: stored as T,
                }
            }
        }
        yield* auditOf(input.repository, input.claims, {
            action: input.action,
            resourceId: input.resourceId,
            outcome: 'denied',
            reason: 'idempotency_conflict',
            metadata: idempotencyAuditMetadata(
                input.kind,
                true,
                input.auditMetadata
            ),
            createdAt: input.now,
        })
        return yield* Effect.fail(
            backupConflict(
                'idempotency_conflict',
                'A request with this idempotency key is already in progress or ended without a replayable result',
                { kind: input.kind }
            )
        )
    })
}

function storeFailure(
    repository: RuntimeAppVolumeBackupsRepositoryShape,
    claims: WorkloadAssertionClaims,
    input: {
        readonly runId: string
        readonly backupId: string | null
        readonly action: string
        readonly error: RuntimeAppG03Error
        readonly metadata: Record<string, unknown>
        readonly now: Date
        readonly runStatus?: RuntimeVolumeBackupRunStatus
        readonly auditOutcome?: 'denied' | 'failed'
        readonly markBackupFailed?: boolean
    }
): Effect.Effect<never, RuntimeAppG03Error> {
    return Effect.gen(function* () {
        const runStatus = input.runStatus ?? runStatusFor(input.error)
        yield* attemptStore(() =>
            repository.updateRun({
                claims,
                runId: input.runId,
                patch: {
                    status: runStatus,
                    error: safeBackupErrorText(input.error),
                    finishedAt: input.now,
                    detail: {
                        outcome: runStatus,
                        reason: input.error.reason,
                    },
                },
            })
        ).pipe(Effect.catch(() => Effect.succeed(null)))
        if (input.markBackupFailed === true && input.backupId !== null) {
            yield* attemptStore(() =>
                repository.markBackupFailed({
                    claims,
                    backupId: input.backupId as string,
                    error: safeBackupErrorText(input.error),
                    updatedAt: input.now,
                })
            ).pipe(Effect.catch(() => Effect.void))
        }
        yield* auditOf(repository, claims, {
            action: input.action,
            resourceId: input.backupId,
            outcome:
                input.auditOutcome ??
                (outcomeFor(input.error) === 'denied' ? 'denied' : 'failed'),
            reason: input.error.reason,
            metadata: {
                ...input.metadata,
                ...(typeof input.error.details.dependency === 'string'
                    ? { dependency: input.error.details.dependency }
                    : {}),
            },
            createdAt: input.now,
        })
        return yield* Effect.fail(input.error)
    })
}

function completeRun<T>(
    repository: RuntimeAppVolumeBackupsRepositoryShape,
    claims: WorkloadAssertionClaims,
    input: {
        readonly runId: string
        readonly status: 'succeeded' | 'failed'
        readonly error?: string | null
        readonly checksum?: string | null
        readonly detail?: Record<string, unknown>
        readonly now: Date
        readonly build: (run: RuntimeAppVolumeBackupRunRow) => T
    }
): Effect.Effect<
    { readonly result: T; readonly run: RuntimeAppVolumeBackupRunRow },
    RuntimeAppG03Error
> {
    return Effect.gen(function* () {
        const finishedAt = input.now
        const updated = yield* attemptStore(() =>
            repository.updateRun({
                claims,
                runId: input.runId,
                patch: {
                    status: input.status,
                    error: input.error ?? null,
                    ...(input.checksum === undefined
                        ? {}
                        : { checksum: input.checksum }),
                    finishedAt,
                    detail: input.detail ?? {},
                },
            })
        )
        if (updated === null) {
            return yield* Effect.fail(
                backupUnavailable(
                    'volume_backup_store_unavailable',
                    'The volume backup run could not be recorded',
                    {
                        dependency: 'volume-backup-store',
                        manualPath: VOLUME_BACKUP_STORE_MANUAL_PATH,
                    }
                )
            )
        }
        const result = input.build(updated)
        const withResult = yield* attemptStore(() =>
            repository.updateRun({
                claims,
                runId: input.runId,
                patch: {
                    detail: {
                        ...(input.detail ?? {}),
                        result,
                    },
                },
            })
        )
        return { result, run: withResult ?? updated }
    })
}

/**
 * Runtime-app workload volume backup service. Every operation is scoped to the
 * workload assertion's own organization/service/deployment and resolves the
 * workload's own storage binding. Artifacts/runs are persisted; secrets are
 * never stored (credentialRef is a reference only).
 */
export class RuntimeAppVolumeBackupsService extends Context.Service<
    RuntimeAppVolumeBackupsService,
    RuntimeAppVolumeBackupsServiceShape
>()('runtime/RuntimeAppVolumeBackupsService') {
    static readonly live = class RuntimeAppVolumeBackupsServiceImpl implements RuntimeAppVolumeBackupsServiceShape {
        private readonly now: () => Date

        constructor(options: RuntimeAppVolumeBackupsServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
        }

        private loadScopedSource(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<
            WorkloadStorageSource,
            RuntimeAppG03Error,
            RuntimeAppG03Repository
        > {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppG03Repository
                const source = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result =
                            await repository.workloadStorageSource(claims)
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () =>
                        backupUnavailable(
                            'volume_backup_store_unavailable',
                            'The workload deployment binding could not be resolved',
                            {
                                dependency: 'runtime-app-store',
                                manualPath:
                                    'Retry when the runtime application store is available',
                            }
                        ),
                })
                if (source === null) {
                    return yield* Effect.fail(
                        backupNotFound(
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
                        backupForbidden(
                            'workload_scope_mismatch',
                            'The deployment binding does not belong to this workload'
                        )
                    )
                }
                return source
            })
        }

        private resolveBinding(
            source: WorkloadStorageSource,
            claims: WorkloadAssertionClaims,
            options: { readonly writable?: boolean } = {}
        ): Effect.Effect<
            Extract<
                ResolvedStorageBinding,
                { storageType: 'volume' | 'local' | 'nfs' }
            >,
            RuntimeAppG03Error
        > {
            const binding = resolveWorkloadStorageBinding(source, claims)
            if (binding === null || binding.storageType === 's3') {
                return Effect.fail(
                    backupPrecondition(
                        'volume_source_unavailable',
                        'The workload has no local, volume or NFS storage mount to back up',
                        {
                            dependency: 'volume-mount',
                            manualPath: VOLUME_SOURCE_MANUAL_PATH,
                        }
                    )
                )
            }
            if (options.writable === true && binding.readOnly) {
                return Effect.fail(
                    backupPrecondition(
                        'volume_source_unavailable',
                        'The workload storage mount is read-only and cannot be restored into',
                        {
                            dependency: 'volume-mount',
                            manualPath: VOLUME_SOURCE_MANUAL_PATH,
                        }
                    )
                )
            }
            return Effect.succeed(binding)
        }

        private validateScopedRow<T extends RuntimeAppVolumeBackupRow>(
            claims: WorkloadAssertionClaims,
            row: T | null
        ): Effect.Effect<T, RuntimeAppG03Error> {
            if (row === null || !backupRowScopeMatches(row, claims)) {
                return Effect.fail(backupNotFound())
            }
            if (!isBackupProvider(row.provider)) {
                return Effect.fail(
                    backupUnavailable(
                        'invalid_backup_provider',
                        'The volume backup has an invalid provider',
                        {
                            dependency: 'volume-backup-store',
                            manualPath: VOLUME_BACKUP_STORE_MANUAL_PATH,
                        }
                    )
                )
            }
            return Effect.succeed(row)
        }

        list(
            claims: WorkloadAssertionClaims,
            query: RuntimeVolumeBackupListQuery
        ): ReturnType<RuntimeAppVolumeBackupsServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppVolumeBackupsRepository
                yield* this.loadScopedSource(claims)
                const parsedLimit =
                    query.limit === undefined ? 20 : Number(query.limit)
                if (
                    !Number.isInteger(parsedLimit) ||
                    parsedLimit < 1 ||
                    parsedLimit > 100
                ) {
                    return yield* Effect.fail(
                        invalidBackupArgument(
                            'invalid_backup_input',
                            'List limit must be an integer between 1 and 100'
                        )
                    )
                }
                const cursorResult = decodeVolumeBackupCursor(query.cursor)
                if (!cursorResult.ok) {
                    return yield* Effect.fail(
                        invalidBackupArgument(
                            cursorResult.reason,
                            cursorResult.message
                        )
                    )
                }
                let volumeName: string | null = null
                if (query.volumeName !== undefined) {
                    const nameResult = validateVolumeBackupName(
                        query.volumeName
                    )
                    if (!nameResult.ok) {
                        return yield* Effect.fail(
                            invalidBackupArgument(
                                nameResult.reason,
                                nameResult.message
                            )
                        )
                    }
                    volumeName = nameResult.value
                }
                const rows = yield* attemptStore(() =>
                    repository.listBackups(claims, {
                        limit: parsedLimit + 1,
                        cursor: cursorResult.value,
                        volumeName,
                    })
                )
                const scoped = rows.filter(
                    (row) =>
                        backupRowScopeMatches(row, claims) &&
                        row.deletedAt === null
                )
                const page = scoped.slice(0, parsedLimit)
                const last = page[page.length - 1]
                const nextCursor =
                    scoped.length > parsedLimit && last !== undefined
                        ? encodeVolumeBackupCursor({
                              createdAt: last.createdAt,
                              id: last.id,
                          })
                        : null
                return {
                    backups: page.map(toVolumeBackupView),
                    nextCursor,
                    generatedAt: this.now().toISOString(),
                }
            })
        }

        get(
            claims: WorkloadAssertionClaims,
            backupId: string
        ): ReturnType<RuntimeAppVolumeBackupsServiceShape['get']> {
            return Effect.gen({ self: this }, function* () {
                const idResult = validateVolumeBackupId(backupId)
                if (!idResult.ok) {
                    return yield* Effect.fail(
                        invalidBackupArgument(idResult.reason, idResult.message)
                    )
                }
                const repository = yield* RuntimeAppVolumeBackupsRepository
                yield* this.loadScopedSource(claims)
                const row = yield* attemptStore(() =>
                    repository.findBackup({
                        claims,
                        backupId: idResult.value,
                    })
                )
                const scoped = yield* this.validateScopedRow(claims, row)
                if (scoped.deletedAt !== null) {
                    return yield* Effect.fail(backupNotFound())
                }
                return toVolumeBackupView(scoped)
            })
        }

        create(
            claims: WorkloadAssertionClaims,
            input: RuntimeVolumeBackupCreateInput,
            options?: RuntimeVolumeBackupMutationOptions
        ): ReturnType<RuntimeAppVolumeBackupsServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const repository = yield* RuntimeAppVolumeBackupsRepository
                const action = 'storage.volume_backup.create'
                const validation = validateBackupCreateInput(input ?? {})
                if (!validation.ok) {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: null,
                        outcome: 'denied',
                        reason: validation.reason,
                        metadata: {},
                        createdAt: now,
                    })
                    return yield* Effect.fail(
                        validation.reason === 'unsupported_compression'
                            ? backupPrecondition(
                                  'unsupported_compression',
                                  validation.message,
                                  {
                                      dependency: 'volume-backup-store',
                                      manualPath:
                                          'Use compression gzip or none',
                                  }
                              )
                            : invalidBackupArgument(
                                  validation.reason,
                                  validation.message
                              )
                    )
                }
                const parsedInput = validation.value
                const keyResult = validateBackupIdempotencyKey(
                    options?.idempotencyKey
                )
                if (!keyResult.ok) {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: null,
                        outcome: 'denied',
                        reason: keyResult.reason,
                        metadata: { volumeName: parsedInput.volumeName },
                        createdAt: now,
                    })
                    return yield* Effect.fail(
                        invalidBackupArgument(
                            keyResult.reason,
                            keyResult.message
                        )
                    )
                }
                const idempotencyKey = keyResult.value
                const requestHash = volumeBackupRequestHash('backup', {
                    volumeName: parsedInput.volumeName,
                    destination: parsedInput.destination,
                    compression: parsedInput.compression,
                    provider: parsedInput.provider,
                })
                const replay =
                    yield* checkIdempotentReplay<RuntimeVolumeBackupCreate>({
                        repository,
                        claims,
                        kind: 'backup',
                        key: idempotencyKey,
                        requestHash,
                        action,
                        resourceId: null,
                        auditMetadata: {
                            volumeName: parsedInput.volumeName,
                            provider: parsedInput.provider,
                        },
                        now,
                    })
                if (replay.kind === 'replay') return replay.result

                const sourceResult = yield* Effect.result(
                    this.loadScopedSource(claims)
                )
                if (sourceResult._tag === 'Failure') {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: null,
                        outcome: outcomeFor(sourceResult.failure),
                        reason: sourceResult.failure.reason,
                        metadata: { volumeName: parsedInput.volumeName },
                        createdAt: now,
                    })
                    return yield* Effect.fail(sourceResult.failure)
                }
                const source = sourceResult.success
                const parsedNativeProvider = nativeProviderOf(
                    parsedInput.provider
                )
                const isNative = parsedNativeProvider !== null
                let localBinding: Extract<
                    ResolvedStorageBinding,
                    { storageType: 'volume' | 'local' | 'nfs' }
                > | null = null
                if (!isNative) {
                    const bindingResult = yield* Effect.result(
                        this.resolveBinding(source, claims)
                    )
                    if (bindingResult._tag === 'Failure') {
                        yield* auditOf(repository, claims, {
                            action,
                            resourceId: null,
                            outcome: 'denied',
                            reason: bindingResult.failure.reason,
                            metadata: {
                                volumeName: parsedInput.volumeName,
                            },
                            createdAt: now,
                        })
                        return yield* Effect.fail(bindingResult.failure)
                    }
                    localBinding = bindingResult.success
                }

                const activeCount = yield* attemptStore(() =>
                    repository.countActiveBackups(
                        claims,
                        parsedInput.volumeName
                    )
                )
                if (activeCount >= RUNTIME_VOLUME_BACKUP_QUOTA_PER_VOLUME) {
                    const quotaError = backupQuotaExceeded(
                        'Volume backup quota exceeded for this volume',
                        {
                            limit: RUNTIME_VOLUME_BACKUP_QUOTA_PER_VOLUME,
                            volumeName: parsedInput.volumeName,
                        }
                    )
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: null,
                        outcome: 'denied',
                        reason: quotaError.reason,
                        metadata: {
                            volumeName: parsedInput.volumeName,
                            limit: RUNTIME_VOLUME_BACKUP_QUOTA_PER_VOLUME,
                        },
                        createdAt: now,
                    })
                    return yield* Effect.fail(quotaError)
                }

                const backupId = randomUUID()
                const runId = randomUUID()
                yield* attemptStore(() =>
                    repository.insertBackup(
                        buildBackupInsert(claims, backupId, parsedInput, now)
                    )
                )
                yield* attemptStore(() =>
                    repository.insertRun(
                        buildRunInsert({
                            id: runId,
                            backupId,
                            claims,
                            volumeName: parsedInput.volumeName,
                            kind: 'backup',
                            provider: parsedInput.provider,
                            destination: parsedInput.destination,
                            idempotencyKey,
                            requestHash,
                            now,
                        })
                    )
                )

                const auditBase = {
                    backupId,
                    volumeName: parsedInput.volumeName,
                    provider: parsedInput.provider,
                    destination: parsedInput.destination,
                    compression: parsedInput.compression,
                }

                if (parsedNativeProvider !== null) {
                    const nativeProvider = parsedNativeProvider
                    const nativeOption = yield* Effect.serviceOption(
                        NativeVolumeSnapshotPort
                    )
                    if (Option.isNone(nativeOption)) {
                        const error = backupPrecondition(
                            'volume_backup_store_unavailable',
                            'Native volume snapshots are unavailable',
                            {
                                dependency: 'node-admin-transport',
                                manualPath: NATIVE_SNAPSHOT_MANUAL_PATH,
                            }
                        )
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId,
                            action,
                            error,
                            metadata: auditBase,
                            now,
                            runStatus: 'refused',
                            auditOutcome: 'denied',
                            markBackupFailed: true,
                        })
                    }
                    const outcomeResult = yield* Effect.result(
                        nativeOption.value
                            .backup({
                                claims,
                                volumeName: parsedInput.volumeName,
                                provider: nativeProvider,
                                ...(idempotencyKey === null
                                    ? {}
                                    : { idempotencyKey }),
                            })
                            .pipe(
                                Effect.mapError((cause) =>
                                    mapNativeError(cause, nativeProvider)
                                )
                            )
                    )
                    if (outcomeResult._tag === 'Failure') {
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId,
                            action,
                            error: outcomeResult.failure,
                            metadata: auditBase,
                            now,
                            markBackupFailed: true,
                        })
                    }
                    const outcome = outcomeResult.success
                    if (outcome.status === 'refused') {
                        const error = nativeRefusalError(
                            outcome.refusal ?? null,
                            outcome.message ??
                                'Native volume snapshot was refused',
                            nativeProvider
                        )
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId,
                            action,
                            error,
                            metadata: auditBase,
                            now,
                            runStatus: 'refused',
                            auditOutcome: 'denied',
                            markBackupFailed: true,
                        })
                    }
                    if (outcome.status === 'failed') {
                        const error = backupUnavailable(
                            'volume_backup_failed',
                            outcome.message ?? 'Native volume snapshot failed',
                            {
                                provider: nativeProvider,
                                dependency:
                                    nativeProvider === 'kubernetes'
                                        ? 'k8s-volume-snapshot'
                                        : 'nomad-volume-snapshot',
                                manualPath: NATIVE_SNAPSHOT_MANUAL_PATH,
                            }
                        )
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId,
                            action,
                            error,
                            metadata: auditBase,
                            now,
                            runStatus: 'failed',
                            auditOutcome: 'failed',
                            markBackupFailed: true,
                        })
                    }
                    const storageLocation =
                        outcome.artifactRef ??
                        `native:${nativeProvider}:${outcome.externalName ?? outcome.operationId ?? backupId}`
                    const durable = outcome.status === 'ready'
                    const manifest = manifestWithMetadata({
                        storeManifest: {
                            ...(outcome.externalNamespace === undefined ||
                            outcome.externalNamespace === null
                                ? {}
                                : {
                                      externalNamespace:
                                          outcome.externalNamespace,
                                  }),
                            ...(outcome.externalName === undefined ||
                            outcome.externalName === null
                                ? {}
                                : { externalName: outcome.externalName }),
                            ...(outcome.externalUid === undefined ||
                            outcome.externalUid === null
                                ? {}
                                : { externalUid: outcome.externalUid }),
                            ...(outcome.operationId === undefined
                                ? {}
                                : { operationId: outcome.operationId }),
                            ...(outcome.artifactRef === undefined ||
                            outcome.artifactRef === null
                                ? {}
                                : { artifactRef: outcome.artifactRef }),
                        },
                        claims,
                        volumeName: parsedInput.volumeName,
                        provider: parsedInput.provider,
                        destination: parsedInput.destination,
                        compression: parsedInput.compression,
                        status: durable ? 'ready' : 'pending',
                        createdAt: now,
                    })
                    const updatedBackup = yield* attemptStore(() =>
                        repository.updateBackupReady({
                            claims,
                            backupId,
                            status: durable ? 'ready' : 'pending',
                            sizeBytes: outcome.sizeBytes ?? 0,
                            checksum: outcome.checksum ?? null,
                            storageLocation,
                            credentialRef: null,
                            manifest,
                            updatedAt: now,
                        })
                    )
                    if (updatedBackup === null) {
                        return yield* Effect.fail(backupNotFound())
                    }
                    if (!durable) {
                        const pendingRun = yield* attemptStore(() =>
                            repository.updateRun({
                                claims,
                                runId,
                                patch: {
                                    status: 'pending',
                                    error: null,
                                    checksum: outcome.checksum ?? null,
                                    detail: {
                                        outcome: 'pending',
                                        ...(outcome.operationId === undefined
                                            ? {}
                                            : {
                                                  operationId:
                                                      outcome.operationId,
                                              }),
                                    },
                                },
                            })
                        )
                        if (pendingRun === null) {
                            return yield* Effect.fail(
                                backupUnavailable(
                                    'volume_backup_store_unavailable',
                                    'The volume backup run could not be recorded',
                                    {
                                        dependency: 'volume-backup-store',
                                        manualPath:
                                            VOLUME_BACKUP_STORE_MANUAL_PATH,
                                    }
                                )
                            )
                        }
                        const result: RuntimeVolumeBackupCreate = {
                            backup: toVolumeBackupView(updatedBackup),
                            run: toVolumeBackupRunView(pendingRun),
                        }
                        yield* attemptStore(() =>
                            repository.updateRun({
                                claims,
                                runId,
                                patch: {
                                    detail: { outcome: 'pending', result },
                                },
                            })
                        )
                        yield* auditOf(repository, claims, {
                            action,
                            resourceId: backupId,
                            outcome: 'allowed',
                            metadata: {
                                ...auditBase,
                                status: 'pending',
                            },
                            createdAt: now,
                        })
                        return result
                    }
                    const completed =
                        yield* completeRun<RuntimeVolumeBackupCreate>(
                            repository,
                            claims,
                            {
                                runId,
                                status: 'succeeded',
                                checksum: outcome.checksum ?? null,
                                now,
                                build: (run) => ({
                                    backup: toVolumeBackupView(updatedBackup),
                                    run: toVolumeBackupRunView(run),
                                }),
                            }
                        )
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: backupId,
                        outcome: 'allowed',
                        metadata: auditBase,
                        createdAt: now,
                    })
                    return completed.result
                }

                const binding = localBinding as Extract<
                    ResolvedStorageBinding,
                    { storageType: 'volume' | 'local' | 'nfs' }
                >
                const store = yield* RuntimeVolumeBackupStorePort
                const createResult = yield* Effect.result(
                    store.create({
                        backupId,
                        volumeName: parsedInput.volumeName,
                        sourcePath: binding.mountPath,
                        compression: parsedInput.compression,
                        destination: parsedInput.destination,
                        provider: parsedInput.provider,
                    })
                )
                if (createResult._tag === 'Failure') {
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId,
                        action,
                        error: createResult.failure,
                        metadata: auditBase,
                        now,
                        markBackupFailed: true,
                    })
                }
                const created: VolumeBackupStoreCreateResult =
                    createResult.success
                const manifest = manifestWithMetadata({
                    storeManifest: created.manifest,
                    claims,
                    volumeName: parsedInput.volumeName,
                    provider: parsedInput.provider,
                    destination: parsedInput.destination,
                    compression: parsedInput.compression,
                    status: 'ready',
                    createdAt: now,
                })
                const updatedBackup = yield* attemptStore(() =>
                    repository.updateBackupReady({
                        claims,
                        backupId,
                        sizeBytes: created.sizeBytes,
                        checksum: created.checksum,
                        storageLocation: created.storageLocation,
                        credentialRef: created.credentialRef,
                        manifest,
                        updatedAt: now,
                    })
                )
                if (updatedBackup === null) {
                    return yield* Effect.fail(backupNotFound())
                }
                const completed = yield* completeRun<RuntimeVolumeBackupCreate>(
                    repository,
                    claims,
                    {
                        runId,
                        status: 'succeeded',
                        checksum: created.checksum,
                        now,
                        build: (run) => ({
                            backup: toVolumeBackupView(updatedBackup),
                            run: toVolumeBackupRunView(run),
                        }),
                    }
                )
                yield* auditOf(repository, claims, {
                    action,
                    resourceId: backupId,
                    outcome: 'allowed',
                    metadata: {
                        ...auditBase,
                        sizeBytes: created.sizeBytes,
                        checksum: created.checksum,
                    },
                    createdAt: now,
                })
                return completed.result
            })
        }

        restore(
            claims: WorkloadAssertionClaims,
            backupId: string,
            input: RuntimeVolumeBackupRestoreInput,
            options?: RuntimeVolumeBackupMutationOptions
        ): ReturnType<RuntimeAppVolumeBackupsServiceShape['restore']> {
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const repository = yield* RuntimeAppVolumeBackupsRepository
                const action = 'storage.volume_backup.restore'
                const idResult = validateVolumeBackupId(backupId)
                if (!idResult.ok) {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: null,
                        outcome: 'denied',
                        reason: idResult.reason,
                        metadata: {},
                        createdAt: now,
                    })
                    return yield* Effect.fail(
                        invalidBackupArgument(idResult.reason, idResult.message)
                    )
                }
                if (input?.confirm !== true) {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: idResult.value,
                        outcome: 'denied',
                        reason: 'invalid_backup_input',
                        metadata: {},
                        createdAt: now,
                    })
                    return yield* Effect.fail(
                        invalidBackupArgument(
                            'invalid_backup_input',
                            'Restore requires confirm: true'
                        )
                    )
                }
                let targetVolumeName: string | null = null
                if (
                    input.targetVolumeName !== undefined &&
                    input.targetVolumeName !== null
                ) {
                    const targetResult = validateVolumeBackupName(
                        input.targetVolumeName
                    )
                    if (!targetResult.ok) {
                        return yield* Effect.fail(
                            invalidBackupArgument(
                                targetResult.reason,
                                targetResult.message
                            )
                        )
                    }
                    targetVolumeName = targetResult.value
                }
                const keyResult = validateBackupIdempotencyKey(
                    options?.idempotencyKey
                )
                if (!keyResult.ok) {
                    return yield* Effect.fail(
                        invalidBackupArgument(
                            keyResult.reason,
                            keyResult.message
                        )
                    )
                }
                const idempotencyKey = keyResult.value
                const requestHash = volumeBackupRequestHash('restore', {
                    backupId: idResult.value,
                    confirm: true,
                    targetVolumeName,
                })
                const replay =
                    yield* checkIdempotentReplay<RuntimeVolumeBackupRestore>({
                        repository,
                        claims,
                        kind: 'restore',
                        key: idempotencyKey,
                        requestHash,
                        action,
                        resourceId: idResult.value,
                        auditMetadata: {
                            ...(targetVolumeName === null
                                ? {}
                                : { targetVolumeName }),
                        },
                        now,
                    })
                if (replay.kind === 'replay') return replay.result

                const sourceResult = yield* Effect.result(
                    this.loadScopedSource(claims)
                )
                if (sourceResult._tag === 'Failure') {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: idResult.value,
                        outcome: outcomeFor(sourceResult.failure),
                        reason: sourceResult.failure.reason,
                        metadata: {},
                        createdAt: now,
                    })
                    return yield* Effect.fail(sourceResult.failure)
                }
                const source = sourceResult.success
                const row = yield* attemptStore(() =>
                    repository.findBackup({
                        claims,
                        backupId: idResult.value,
                    })
                )
                const artifactResult = yield* Effect.result(
                    this.validateScopedRow(claims, row)
                )
                if (artifactResult._tag === 'Failure') {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: idResult.value,
                        outcome: 'denied',
                        reason: artifactResult.failure.reason,
                        metadata: {},
                        createdAt: now,
                    })
                    return yield* Effect.fail(artifactResult.failure)
                }
                const artifact = artifactResult.success
                if (artifact.deletedAt !== null) {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: idResult.value,
                        outcome: 'denied',
                        reason: 'backup_not_found',
                        metadata: {},
                        createdAt: now,
                    })
                    return yield* Effect.fail(backupNotFound())
                }

                const resolvedTarget = targetVolumeName ?? artifact.volumeName
                if (resolvedTarget !== artifact.volumeName) {
                    const error = invalidBackupArgument(
                        'invalid_backup_input',
                        'Restore target volume must be the backup volume owned by this workload',
                        { targetVolumeName: resolvedTarget }
                    )
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: artifact.id,
                        outcome: 'denied',
                        reason: error.reason,
                        metadata: { volumeName: resolvedTarget },
                        createdAt: now,
                    })
                    return yield* Effect.fail(error)
                }

                const runId = randomUUID()
                yield* attemptStore(() =>
                    repository.insertRun(
                        buildRunInsert({
                            id: runId,
                            backupId: artifact.id,
                            claims,
                            volumeName: resolvedTarget,
                            kind: 'restore',
                            provider: artifact.provider,
                            destination: artifact.destination,
                            checksum: artifact.checksum,
                            idempotencyKey,
                            requestHash,
                            now,
                        })
                    )
                )
                const auditBase = {
                    backupId: artifact.id,
                    volumeName: resolvedTarget,
                    provider: artifact.provider,
                    destination: artifact.destination,
                }
                if (artifact.status !== 'ready') {
                    const error = backupConflict(
                        'backup_not_ready',
                        `Volume backup is ${artifact.status} and cannot be restored`,
                        { status: artifact.status }
                    )
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId: artifact.id,
                        action,
                        error,
                        metadata: auditBase,
                        now,
                        runStatus: 'refused',
                        auditOutcome: 'denied',
                    })
                }

                const stateOption = yield* Effect.serviceOption(
                    RuntimeVolumeBackupStatePort
                )
                if (Option.isNone(stateOption)) {
                    const error = backupPrecondition(
                        'volume_state_unavailable',
                        'The deployment state provider is unavailable',
                        {
                            dependency: 'deployment-state',
                            manualPath: VOLUME_STATE_MANUAL_PATH,
                        }
                    )
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId: artifact.id,
                        action,
                        error,
                        metadata: auditBase,
                        now,
                        runStatus: 'refused',
                        auditOutcome: 'denied',
                    })
                }
                const stateResult = yield* Effect.result(
                    stateOption.value.volumeState(claims, resolvedTarget).pipe(
                        Effect.mapError((cause) =>
                            cause instanceof RuntimeAppG03Error
                                ? cause
                                : backupPrecondition(
                                      'volume_state_unavailable',
                                      'The deployment state provider is unavailable',
                                      {
                                          dependency: 'deployment-state',
                                          manualPath: VOLUME_STATE_MANUAL_PATH,
                                      }
                                  )
                        )
                    )
                )
                if (stateResult._tag === 'Failure') {
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId: artifact.id,
                        action,
                        error: stateResult.failure,
                        metadata: auditBase,
                        now,
                        runStatus: 'refused',
                        auditOutcome: 'denied',
                    })
                }
                const state = stateResult.success
                if (state.running || state.mounted) {
                    const error = backupConflict(
                        'volume_in_use',
                        'The volume is in use by a running/mounted deployment; stop it before restoring',
                        {
                            volumeName: resolvedTarget,
                            running: state.running,
                            mounted: state.mounted,
                            deploymentStatus: state.deploymentStatus,
                        }
                    )
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId: artifact.id,
                        action,
                        error,
                        metadata: auditBase,
                        now,
                        runStatus: 'refused',
                        auditOutcome: 'denied',
                    })
                }

                const restoreNativeProvider = nativeProviderOf(
                    artifact.provider
                )
                if (restoreNativeProvider !== null) {
                    const nativeProvider = restoreNativeProvider
                    const nativeOption = yield* Effect.serviceOption(
                        NativeVolumeSnapshotPort
                    )
                    if (Option.isNone(nativeOption)) {
                        const error = backupPrecondition(
                            'volume_backup_store_unavailable',
                            'Native volume snapshots are unavailable',
                            {
                                dependency: 'node-admin-transport',
                                manualPath: NATIVE_SNAPSHOT_MANUAL_PATH,
                            }
                        )
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId: artifact.id,
                            action,
                            error,
                            metadata: auditBase,
                            now,
                            runStatus: 'refused',
                            auditOutcome: 'denied',
                        })
                    }
                    const snapshotRef = nativeSnapshotRefOf(
                        artifact.manifest ?? {}
                    )
                    const outcomeResult = yield* Effect.result(
                        nativeOption.value
                            .restore({
                                claims,
                                volumeName: resolvedTarget,
                                provider: nativeProvider,
                                snapshotRef,
                                targetVolumeName: resolvedTarget,
                                confirm: true,
                                ...(idempotencyKey === null
                                    ? {}
                                    : { idempotencyKey }),
                            })
                            .pipe(
                                Effect.mapError((cause) =>
                                    mapNativeError(cause, nativeProvider)
                                )
                            )
                    )
                    if (outcomeResult._tag === 'Failure') {
                        const failure = outcomeResult.failure
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId: artifact.id,
                            action,
                            error: failure,
                            metadata: auditBase,
                            now,
                            runStatus:
                                failure.reason === 'checksum_mismatch'
                                    ? 'failed'
                                    : runStatusFor(failure),
                            auditOutcome:
                                failure.reason === 'checksum_mismatch'
                                    ? 'denied'
                                    : outcomeFor(failure),
                        })
                    }
                    const outcome = outcomeResult.success
                    if (outcome.status === 'refused') {
                        const error = nativeRefusalError(
                            outcome.refusal ?? null,
                            outcome.message ??
                                'Native volume snapshot restore was refused',
                            nativeProvider
                        )
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId: artifact.id,
                            action,
                            error,
                            metadata: auditBase,
                            now,
                            runStatus: 'refused',
                            auditOutcome: 'denied',
                        })
                    }
                    if (
                        outcome.status === 'failed' ||
                        outcome.status === 'pending'
                    ) {
                        const error = backupUnavailable(
                            outcome.status === 'pending'
                                ? 'volume_restore_pending'
                                : 'volume_restore_failed',
                            outcome.message ??
                                (outcome.status === 'pending'
                                    ? 'Native volume restore is still pending'
                                    : 'Native volume restore failed'),
                            {
                                provider: nativeProvider,
                                dependency:
                                    nativeProvider === 'kubernetes'
                                        ? 'k8s-volume-snapshot'
                                        : 'nomad-volume-snapshot',
                                manualPath: NATIVE_SNAPSHOT_MANUAL_PATH,
                            }
                        )
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId: artifact.id,
                            action,
                            error,
                            metadata: auditBase,
                            now,
                            runStatus: 'failed',
                            auditOutcome: 'failed',
                        })
                    }
                    const restoredAt = now.toISOString()
                    const completed =
                        yield* completeRun<RuntimeVolumeBackupRestore>(
                            repository,
                            claims,
                            {
                                runId,
                                status: 'succeeded',
                                checksum: artifact.checksum,
                                now,
                                build: (run) => ({
                                    backupId: artifact.id,
                                    volumeName: resolvedTarget,
                                    restoredAt,
                                    source: `native:${nativeProvider}`,
                                    run: toVolumeBackupRunView(run),
                                    message:
                                        outcome.message ??
                                        `Restored volume '${resolvedTarget}' from native snapshot`,
                                }),
                            }
                        )
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: artifact.id,
                        outcome: 'allowed',
                        metadata: {
                            ...auditBase,
                            checksum: artifact.checksum,
                        },
                        createdAt: now,
                    })
                    return completed.result
                }

                if (artifact.checksum === null || artifact.checksum === '') {
                    const error = backupConflict(
                        'backup_not_ready',
                        'The backup artifact has no recorded checksum',
                        {}
                    )
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId: artifact.id,
                        action,
                        error,
                        metadata: auditBase,
                        now,
                        runStatus: 'refused',
                        auditOutcome: 'denied',
                    })
                }
                const binding = yield* Effect.result(
                    this.resolveBinding(source, claims, { writable: true })
                )
                if (binding._tag === 'Failure') {
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId: artifact.id,
                        action,
                        error: binding.failure,
                        metadata: auditBase,
                        now,
                        runStatus: 'refused',
                        auditOutcome: 'denied',
                    })
                }
                const store = yield* RuntimeVolumeBackupStorePort
                const restoreResult = yield* Effect.result(
                    store.restore({
                        ...artifactRefOf(artifact),
                        targetPath: binding.success.mountPath,
                    })
                )
                if (restoreResult._tag === 'Failure') {
                    const failure = restoreResult.failure
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId: artifact.id,
                        action,
                        error: failure,
                        metadata: auditBase,
                        now,
                        runStatus:
                            failure.reason === 'checksum_mismatch'
                                ? 'failed'
                                : runStatusFor(failure),
                        auditOutcome:
                            failure.reason === 'checksum_mismatch'
                                ? 'denied'
                                : outcomeFor(failure),
                    })
                }
                const restored = restoreResult.success
                const completed =
                    yield* completeRun<RuntimeVolumeBackupRestore>(
                        repository,
                        claims,
                        {
                            runId,
                            status: 'succeeded',
                            checksum: artifact.checksum,
                            now,
                            build: (run) => ({
                                backupId: artifact.id,
                                volumeName: resolvedTarget,
                                restoredAt: restored.restoredAt.toISOString(),
                                source: artifact.destination,
                                run: toVolumeBackupRunView(run),
                                message: `Restored volume '${resolvedTarget}' from backup '${artifact.id}' (${String(restored.restoredFileCount)} files)`,
                            }),
                        }
                    )
                yield* auditOf(repository, claims, {
                    action,
                    resourceId: artifact.id,
                    outcome: 'allowed',
                    metadata: {
                        ...auditBase,
                        checksum: artifact.checksum,
                        restoredFileCount: restored.restoredFileCount,
                    },
                    createdAt: now,
                })
                return completed.result
            })
        }

        drill(
            claims: WorkloadAssertionClaims,
            backupId: string,
            options?: RuntimeVolumeBackupMutationOptions
        ): ReturnType<RuntimeAppVolumeBackupsServiceShape['drill']> {
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const repository = yield* RuntimeAppVolumeBackupsRepository
                const action = 'storage.volume_backup.drill'
                const idResult = validateVolumeBackupId(backupId)
                if (!idResult.ok) {
                    return yield* Effect.fail(
                        invalidBackupArgument(idResult.reason, idResult.message)
                    )
                }
                const keyResult = validateBackupIdempotencyKey(
                    options?.idempotencyKey
                )
                if (!keyResult.ok) {
                    return yield* Effect.fail(
                        invalidBackupArgument(
                            keyResult.reason,
                            keyResult.message
                        )
                    )
                }
                const idempotencyKey = keyResult.value
                const requestHash = volumeBackupRequestHash('drill', {
                    backupId: idResult.value,
                })
                const replay =
                    yield* checkIdempotentReplay<RuntimeVolumeBackupDrill>({
                        repository,
                        claims,
                        kind: 'drill',
                        key: idempotencyKey,
                        requestHash,
                        action,
                        resourceId: idResult.value,
                        auditMetadata: {},
                        now,
                    })
                if (replay.kind === 'replay') return replay.result

                const drillSource = yield* Effect.result(
                    this.loadScopedSource(claims)
                )
                if (drillSource._tag === 'Failure') {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: idResult.value,
                        outcome: outcomeFor(drillSource.failure),
                        reason: drillSource.failure.reason,
                        metadata: {},
                        createdAt: now,
                    })
                    return yield* Effect.fail(drillSource.failure)
                }
                const row = yield* attemptStore(() =>
                    repository.findBackup({
                        claims,
                        backupId: idResult.value,
                    })
                )
                const artifactResult = yield* Effect.result(
                    this.validateScopedRow(claims, row)
                )
                if (artifactResult._tag === 'Failure') {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: idResult.value,
                        outcome: 'denied',
                        reason: artifactResult.failure.reason,
                        metadata: {},
                        createdAt: now,
                    })
                    return yield* Effect.fail(artifactResult.failure)
                }
                const artifact = artifactResult.success
                if (artifact.deletedAt !== null) {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: idResult.value,
                        outcome: 'denied',
                        reason: 'backup_not_found',
                        metadata: {},
                        createdAt: now,
                    })
                    return yield* Effect.fail(backupNotFound())
                }
                const runId = randomUUID()
                yield* attemptStore(() =>
                    repository.insertRun(
                        buildRunInsert({
                            id: runId,
                            backupId: artifact.id,
                            claims,
                            volumeName: artifact.volumeName,
                            kind: 'drill',
                            provider: artifact.provider,
                            destination: artifact.destination,
                            checksum: artifact.checksum,
                            idempotencyKey,
                            requestHash,
                            now,
                        })
                    )
                )
                const auditBase = {
                    backupId: artifact.id,
                    volumeName: artifact.volumeName,
                    provider: artifact.provider,
                    destination: artifact.destination,
                }
                if (artifact.status !== 'ready') {
                    const error = backupConflict(
                        'backup_not_ready',
                        `Volume backup is ${artifact.status} and cannot be drilled`,
                        { status: artifact.status }
                    )
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId: artifact.id,
                        action,
                        error,
                        metadata: auditBase,
                        now,
                        runStatus: 'refused',
                        auditOutcome: 'denied',
                    })
                }
                const drillNativeProvider = nativeProviderOf(artifact.provider)
                if (drillNativeProvider !== null) {
                    const dependency =
                        drillNativeProvider === 'kubernetes'
                            ? 'k8s-volume-snapshot'
                            : 'nomad-volume-snapshot'
                    const error = backupPrecondition(
                        'drill_target_unavailable',
                        'Native volume snapshots cannot be drilled into an isolated directory by the platform',
                        {
                            dependency,
                            manualPath:
                                'Restore the native snapshot into a scratch volume with cluster tooling and verify it outside the live volume',
                        }
                    )
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId: artifact.id,
                        action,
                        error,
                        metadata: auditBase,
                        now,
                        runStatus: 'refused',
                        auditOutcome: 'denied',
                    })
                }
                const store = yield* RuntimeVolumeBackupStorePort
                const drillResult = yield* Effect.result(
                    store.drill(artifactRefOf(artifact))
                )
                if (drillResult._tag === 'Failure') {
                    const failure = drillResult.failure
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId: artifact.id,
                        action,
                        error: failure,
                        metadata: auditBase,
                        now,
                        runStatus:
                            failure.reason === 'checksum_mismatch'
                                ? 'failed'
                                : runStatusFor(failure),
                        auditOutcome:
                            failure.reason === 'checksum_mismatch'
                                ? 'denied'
                                : outcomeFor(failure),
                    })
                }
                const drill: VolumeBackupStoreDrillResult = drillResult.success
                if (!drill.checksumVerified) {
                    const error = backupConflict(
                        'checksum_mismatch',
                        'Backup artifact checksum does not match the recorded checksum',
                        {
                            backupId: artifact.id,
                            dependency: 'volume-backup-store',
                        }
                    )
                    return yield* storeFailure(repository, claims, {
                        runId,
                        backupId: artifact.id,
                        action,
                        error,
                        metadata: auditBase,
                        now,
                        runStatus: 'failed',
                        auditOutcome: 'denied',
                    })
                }
                if (!drill.manifestValid) {
                    const failedMessage =
                        drill.message ??
                        'The restored archive does not match the recorded backup manifest'
                    const completed =
                        yield* completeRun<RuntimeVolumeBackupDrill>(
                            repository,
                            claims,
                            {
                                runId,
                                status: 'failed',
                                error: failedMessage,
                                checksum: artifact.checksum,
                                now,
                                build: (run) => ({
                                    backupId: artifact.id,
                                    status: 'failed' as const,
                                    checksumVerified: true,
                                    manifestValid: false,
                                    restoredFileCount: drill.restoredFileCount,
                                    message: failedMessage,
                                    run: toVolumeBackupRunView(run),
                                }),
                            }
                        )
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: artifact.id,
                        outcome: 'failed',
                        reason: 'manifest_invalid',
                        metadata: {
                            ...auditBase,
                            checksum: artifact.checksum,
                            manifestValid: false,
                        },
                        createdAt: now,
                    })
                    return completed.result
                }
                const message =
                    drill.message ??
                    `Restore drill extracted ${String(drill.restoredFileCount ?? 0)} files into an isolated directory; the live volume was not touched`
                const completed = yield* completeRun<RuntimeVolumeBackupDrill>(
                    repository,
                    claims,
                    {
                        runId,
                        status: 'succeeded',
                        checksum: artifact.checksum,
                        now,
                        build: (run) => ({
                            backupId: artifact.id,
                            status: 'succeeded' as const,
                            checksumVerified: true,
                            manifestValid: true,
                            restoredFileCount: drill.restoredFileCount,
                            message,
                            run: toVolumeBackupRunView(run),
                        }),
                    }
                )
                yield* auditOf(repository, claims, {
                    action,
                    resourceId: artifact.id,
                    outcome: 'allowed',
                    metadata: {
                        ...auditBase,
                        checksum: artifact.checksum,
                        restoredFileCount: drill.restoredFileCount,
                    },
                    createdAt: now,
                })
                return completed.result
            })
        }

        delete(
            claims: WorkloadAssertionClaims,
            backupId: string,
            options?: RuntimeVolumeBackupMutationOptions
        ): ReturnType<RuntimeAppVolumeBackupsServiceShape['delete']> {
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const repository = yield* RuntimeAppVolumeBackupsRepository
                const action = 'storage.volume_backup.delete'
                const idResult = validateVolumeBackupId(backupId)
                if (!idResult.ok) {
                    return yield* Effect.fail(
                        invalidBackupArgument(idResult.reason, idResult.message)
                    )
                }
                const keyResult = validateBackupIdempotencyKey(
                    options?.idempotencyKey
                )
                if (!keyResult.ok) {
                    return yield* Effect.fail(
                        invalidBackupArgument(
                            keyResult.reason,
                            keyResult.message
                        )
                    )
                }
                const idempotencyKey = keyResult.value
                const requestHash = volumeBackupRequestHash('delete', {
                    backupId: idResult.value,
                })
                const replay =
                    yield* checkIdempotentReplay<RuntimeVolumeBackupDelete>({
                        repository,
                        claims,
                        kind: 'delete',
                        key: idempotencyKey,
                        requestHash,
                        action,
                        resourceId: idResult.value,
                        auditMetadata: {},
                        now,
                    })
                if (replay.kind === 'replay') return replay.result

                const deleteSource = yield* Effect.result(
                    this.loadScopedSource(claims)
                )
                if (deleteSource._tag === 'Failure') {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: idResult.value,
                        outcome: outcomeFor(deleteSource.failure),
                        reason: deleteSource.failure.reason,
                        metadata: {},
                        createdAt: now,
                    })
                    return yield* Effect.fail(deleteSource.failure)
                }
                const row = yield* attemptStore(() =>
                    repository.findBackup({
                        claims,
                        backupId: idResult.value,
                        includeDeleted: true,
                    })
                )
                const artifactResult = yield* Effect.result(
                    this.validateScopedRow(claims, row)
                )
                if (artifactResult._tag === 'Failure') {
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: idResult.value,
                        outcome: 'denied',
                        reason: artifactResult.failure.reason,
                        metadata: {},
                        createdAt: now,
                    })
                    return yield* Effect.fail(artifactResult.failure)
                }
                const artifact = artifactResult.success
                if (artifact.deletedAt !== null) {
                    const result: RuntimeVolumeBackupDelete = {
                        deleted: true,
                        backupId: artifact.id,
                    }
                    yield* auditOf(repository, claims, {
                        action,
                        resourceId: artifact.id,
                        outcome: 'allowed',
                        reason: 'already_deleted',
                        metadata: {
                            backupId: artifact.id,
                            volumeName: artifact.volumeName,
                        },
                        createdAt: now,
                    })
                    return result
                }
                const runId = randomUUID()
                yield* attemptStore(() =>
                    repository.insertRun(
                        buildRunInsert({
                            id: runId,
                            backupId: artifact.id,
                            claims,
                            volumeName: artifact.volumeName,
                            kind: 'delete',
                            provider: artifact.provider,
                            destination: artifact.destination,
                            checksum: artifact.checksum,
                            idempotencyKey,
                            requestHash,
                            now,
                        })
                    )
                )
                const auditBase = {
                    backupId: artifact.id,
                    volumeName: artifact.volumeName,
                    provider: artifact.provider,
                    destination: artifact.destination,
                }
                const deleteNativeProvider = nativeProviderOf(artifact.provider)
                if (deleteNativeProvider !== null) {
                    const nativeProvider = deleteNativeProvider
                    const nativeOption = yield* Effect.serviceOption(
                        NativeVolumeSnapshotPort
                    )
                    if (Option.isNone(nativeOption)) {
                        const error = backupPrecondition(
                            'volume_backup_store_unavailable',
                            'Native volume snapshots are unavailable',
                            {
                                dependency: 'node-admin-transport',
                                manualPath: NATIVE_SNAPSHOT_MANUAL_PATH,
                            }
                        )
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId: artifact.id,
                            action,
                            error,
                            metadata: auditBase,
                            now,
                            runStatus: 'refused',
                            auditOutcome: 'denied',
                        })
                    }
                    const snapshotRef = nativeSnapshotRefOf(
                        artifact.manifest ?? {}
                    )
                    const outcomeResult = yield* Effect.result(
                        nativeOption.value
                            .delete({
                                claims,
                                volumeName: artifact.volumeName,
                                provider: nativeProvider,
                                snapshotRef,
                                ...(idempotencyKey === null
                                    ? {}
                                    : { idempotencyKey }),
                            })
                            .pipe(
                                Effect.mapError((cause) =>
                                    mapNativeError(cause, nativeProvider)
                                )
                            )
                    )
                    if (outcomeResult._tag === 'Failure') {
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId: artifact.id,
                            action,
                            error: backupUnavailable(
                                'volume_backup_store_unavailable',
                                'The native snapshot could not be deleted',
                                {
                                    ...outcomeResult.failure.details,
                                    dependency:
                                        outcomeResult.failure.details
                                            .dependency ??
                                        'node-admin-transport',
                                    manualPath: NATIVE_SNAPSHOT_MANUAL_PATH,
                                }
                            ),
                            metadata: auditBase,
                            now,
                            runStatus: 'failed',
                            auditOutcome: 'failed',
                        })
                    }
                    const outcome = outcomeResult.success
                    if (outcome.status === 'refused') {
                        const error = nativeRefusalError(
                            outcome.refusal ?? null,
                            outcome.message ??
                                'Native volume snapshot delete was refused',
                            nativeProvider
                        )
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId: artifact.id,
                            action,
                            error,
                            metadata: auditBase,
                            now,
                            runStatus: 'refused',
                            auditOutcome: 'denied',
                        })
                    }
                    if (outcome.status !== 'ready') {
                        const error = backupUnavailable(
                            'volume_backup_store_unavailable',
                            outcome.message ??
                                'Native volume snapshot delete failed',
                            {
                                provider: nativeProvider,
                                dependency:
                                    nativeProvider === 'kubernetes'
                                        ? 'k8s-volume-snapshot'
                                        : 'nomad-volume-snapshot',
                                manualPath: NATIVE_SNAPSHOT_MANUAL_PATH,
                            }
                        )
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId: artifact.id,
                            action,
                            error,
                            metadata: auditBase,
                            now,
                            runStatus: 'failed',
                            auditOutcome: 'failed',
                        })
                    }
                } else {
                    const store = yield* RuntimeVolumeBackupStorePort
                    const deleteResult = yield* Effect.result(
                        store.delete(artifactRefOf(artifact))
                    )
                    if (deleteResult._tag === 'Failure') {
                        const failure = deleteResult.failure
                        return yield* storeFailure(repository, claims, {
                            runId,
                            backupId: artifact.id,
                            action,
                            error: backupUnavailable(
                                'volume_backup_store_unavailable',
                                'The backup artifact could not be deleted from the store',
                                {
                                    ...failure.details,
                                    dependency:
                                        failure.details.dependency ??
                                        'volume-backup-store',
                                    manualPath:
                                        typeof failure.details.manualPath ===
                                        'string'
                                            ? failure.details.manualPath
                                            : VOLUME_BACKUP_STORE_MANUAL_PATH,
                                }
                            ),
                            metadata: auditBase,
                            now,
                            runStatus: 'failed',
                            auditOutcome: 'failed',
                        })
                    }
                }
                yield* attemptStore(() =>
                    repository.markBackupDeleted({
                        claims,
                        backupId: artifact.id,
                        deletedAt: now,
                    })
                )
                const completed = yield* completeRun<RuntimeVolumeBackupDelete>(
                    repository,
                    claims,
                    {
                        runId,
                        status: 'succeeded',
                        now,
                        build: () => ({
                            deleted: true as const,
                            backupId: artifact.id,
                        }),
                    }
                )
                yield* auditOf(repository, claims, {
                    action,
                    resourceId: artifact.id,
                    outcome: 'allowed',
                    metadata: auditBase,
                    createdAt: now,
                })
                return completed.result
            })
        }
    }
}
