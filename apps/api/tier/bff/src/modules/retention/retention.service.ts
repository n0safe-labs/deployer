import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect, Exit, Result } from 'effect'

import type {
    RetentionPolicy,
    RetentionPolicyInput,
    RetentionRun,
    RetentionRunListQuery,
    RetentionStatus,
    RetentionTrigger,
} from '@deployer/bff-contracts/modules/retention/retention'
import type { RuntimeLogRow } from '@deployer/schema/global/runtime/logs'
import type {
    RuntimeLogRetentionCheckpoint,
    RuntimeLogRetentionPolicyRow,
    RuntimeLogRetentionRunRow,
} from '@deployer/schema/global/runtime/runtime-log-retention'
import {
    DatabasePort,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeLogArchivePort,
    type RuntimeLogArchiveRecord,
    type RuntimeLogArchivePortShape,
} from './retention.archive'
import {
    RuntimeLogRetentionArchiveUnavailableError,
    RuntimeLogRetentionLeaseLostError,
    RuntimeLogRetentionPolicyInvalidError,
    RuntimeLogRetentionPolicyNotFoundError,
    RuntimeLogRetentionPolicyValidationError,
    RuntimeLogRetentionRunInProgressError,
    RuntimeLogRetentionValidationError,
} from './retention.errors'
import {
    RuntimeLogRetentionRepository,
    type RuntimeLogRetentionBatchCursor,
    type RuntimeLogRetentionRepositoryShape,
} from './retention.repository'
import {
    computeRetentionCutoff,
    inspectStoredPolicy,
    RUNTIME_LOG_ARCHIVE_DEPENDENCY,
    RUNTIME_LOG_ARCHIVE_MANUAL_PATH,
    RUNTIME_LOG_RETENTION_DEFAULT_BATCH_SIZE,
    RUNTIME_LOG_RETENTION_DEFAULT_MAX_BATCHES,
    RUNTIME_LOG_RETENTION_LEASE_MS,
    RUNTIME_LOG_RETENTION_MAX_BATCH_SIZE,
    RUNTIME_LOG_RETENTION_MAX_MAX_BATCHES,
    RUNTIME_LOG_RETENTION_SCHEDULED_POLICY_LIMIT,
    retentionScopeKey,
    retentionScopeOfPolicy,
    scopeExclusionsFor,
    validateRetentionPolicyInput,
    type RetentionScope,
    type ScopeExclusion,
    type StoredPolicyInspection,
} from './retention.rules'

const ZERO = 0

export type RuntimeLogRetentionServiceOptions = {
    readonly now?: () => Date
    readonly leaseMs?: number
    readonly batchSize?: number
    readonly maxBatches?: number
    readonly leaseOwner?: () => string
}

export type RuntimeLogRetentionEnforceInput = {
    readonly policyId?: string | undefined
    readonly projectId?: string | undefined
    readonly serviceId?: string | undefined
    readonly scope?:
        | {
              readonly projectId?: string | null | undefined
              readonly serviceId?: string | null | undefined
          }
        | undefined
    readonly trigger: RetentionTrigger
    readonly dryRun?: boolean | undefined
    readonly batchSize?: number | undefined
    readonly maxBatches?: number | undefined
    readonly actorId?: string | null | undefined
}

export type RuntimeLogRetentionEnforcementError =
    | StorageFailure
    | RuntimeLogRetentionPolicyNotFoundError
    | RuntimeLogRetentionPolicyInvalidError
    | RuntimeLogRetentionValidationError
    | RuntimeLogRetentionRunInProgressError
    | RuntimeLogRetentionArchiveUnavailableError
    | RuntimeLogRetentionLeaseLostError

export type RuntimeLogRetentionServiceRequirements =
    RuntimeLogRetentionRepository | RuntimeLogArchivePort | DatabasePort

export type RuntimeLogRetentionServiceShape = {
    readonly listPolicies: () => Effect.Effect<
        { readonly items: RetentionPolicy[] },
        StorageFailure,
        RuntimeLogRetentionServiceRequirements
    >
    readonly getPolicy: (
        id: string
    ) => Effect.Effect<
        RetentionPolicy,
        StorageFailure | RuntimeLogRetentionPolicyNotFoundError,
        RuntimeLogRetentionServiceRequirements
    >
    readonly upsertPolicy: (
        input: RetentionPolicyInput,
        actorId: string
    ) => Effect.Effect<
        RetentionPolicy,
        StorageFailure | RuntimeLogRetentionPolicyValidationError,
        RuntimeLogRetentionServiceRequirements
    >
    readonly deletePolicy: (
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        StorageFailure | RuntimeLogRetentionPolicyNotFoundError,
        RuntimeLogRetentionServiceRequirements
    >
    readonly status: () => Effect.Effect<
        RetentionStatus,
        StorageFailure,
        RuntimeLogRetentionServiceRequirements
    >
    readonly listRuns: (
        query: RetentionRunListQuery
    ) => Effect.Effect<
        { readonly items: RetentionRun[] },
        StorageFailure,
        RuntimeLogRetentionServiceRequirements
    >
    readonly enforce: (
        input: RuntimeLogRetentionEnforceInput
    ) => Effect.Effect<
        RetentionRun,
        RuntimeLogRetentionEnforcementError,
        RuntimeLogRetentionServiceRequirements
    >
    readonly enforceScheduled: () => Effect.Effect<
        { readonly runs: RetentionRun[] },
        StorageFailure,
        RuntimeLogRetentionServiceRequirements
    >
}

type Progress = {
    eligible: number
    eligibleBytes: number
    deleted: number
    archived: number
    batches: number
    cursor: RuntimeLogRetentionBatchCursor | null
    lastCheckpoint: RuntimeLogRetentionCheckpoint | null
}

type BatchOutcome =
    | { readonly kind: 'done' }
    | { readonly kind: 'partial' }
    | {
          readonly kind: 'archive_failed'
          readonly reason: string
          readonly detail: string
          readonly manualPath: string
      }
    | { readonly kind: 'lease_lost'; readonly reason: string }

function messageOf(cause: unknown): string {
    const raw =
        cause instanceof Error
            ? cause.message
            : typeof cause === 'object' &&
                cause !== null &&
                'message' in cause &&
                typeof (cause as { readonly message?: unknown }).message ===
                    'string'
              ? (cause as { readonly message: string }).message
              : String(cause)
    const text = raw.trim() === '' ? String(cause) : raw
    return text.length > 1000 ? `${text.slice(0, 1000)}…` : text
}

function messageByteLength(message: string): number {
    return Buffer.byteLength(message, 'utf8')
}

function sumMessageBytes(rows: readonly RuntimeLogRow[]): number {
    let total = 0
    for (const row of rows) total += messageByteLength(row.message)
    return total
}

function checkpointOfCursor(
    cursor: RuntimeLogRetentionBatchCursor | null
): RuntimeLogRetentionCheckpoint | null {
    if (cursor === null) return null
    return {
        cursorOccurredAt: cursor.occurredAt.toISOString(),
        cursorId: cursor.id,
    }
}

function cursorOfState(input: {
    readonly cursorOccurredAt: Date | null
    readonly cursorId: string | null
}): RuntimeLogRetentionBatchCursor | null {
    if (input.cursorOccurredAt === null || input.cursorId === null) return null
    return { occurredAt: input.cursorOccurredAt, id: input.cursorId }
}

function toPolicyView(row: RuntimeLogRetentionPolicyRow): RetentionPolicy {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        scopeKey: row.scopeKey,
        name: row.name,
        enabled: row.enabled,
        retentionDays: row.retentionDays,
        maxBytes: row.maxBytes,
        maxEntries: row.maxEntries,
        archiveBeforeDelete: row.archiveBeforeDelete,
        rowVersion: row.rowVersion,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toRunView(row: RuntimeLogRetentionRunRow): RetentionRun {
    return {
        id: row.id,
        policyId: row.policyId,
        organizationId: row.organizationId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        scopeKey: row.scopeKey,
        trigger: row.trigger,
        status: row.status,
        dryRun: row.dryRun,
        cutoff: row.cutoff === null ? null : row.cutoff.toISOString(),
        eligible: row.eligible,
        eligibleBytes: row.eligibleBytes,
        deleted: row.deleted,
        archived: row.archived,
        batches: row.batches,
        checkpoint: row.checkpoint,
        error: row.error,
        refusalCode: row.refusalCode,
        dependency: row.dependency,
        notChecked: [...row.notChecked],
        actorId: row.actorId,
        startedAt: row.startedAt.toISOString(),
        finishedAt:
            row.finishedAt === null ? null : row.finishedAt.toISOString(),
    }
}

function toArchiveRecord(row: RuntimeLogRow): RuntimeLogArchiveRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        occurredAt: row.occurredAt.toISOString(),
        fingerprint: row.fingerprint,
        containerId: row.containerId,
        containerName: row.containerName,
        stream: row.stream,
        level: row.level,
        message: row.message,
        source: row.source,
    }
}

function validateRunLimit(
    batchSize: number | undefined,
    maxBatches: number | undefined
): string | null {
    if (
        batchSize !== undefined &&
        (!Number.isSafeInteger(batchSize) ||
            batchSize < 1 ||
            batchSize > RUNTIME_LOG_RETENTION_MAX_BATCH_SIZE)
    ) {
        return `batchSize must be an integer between 1 and ${String(RUNTIME_LOG_RETENTION_MAX_BATCH_SIZE)}.`
    }
    if (
        maxBatches !== undefined &&
        (!Number.isSafeInteger(maxBatches) ||
            maxBatches < 1 ||
            maxBatches > RUNTIME_LOG_RETENTION_MAX_MAX_BATCHES)
    ) {
        return `maxBatches must be an integer between 1 and ${String(RUNTIME_LOG_RETENTION_MAX_MAX_BATCHES)}.`
    }
    return null
}

export class RuntimeLogRetentionService extends Context.Service<
    RuntimeLogRetentionService,
    RuntimeLogRetentionServiceShape
>()('bff/RuntimeLogRetentionService') {
    static readonly live = class RuntimeLogRetentionServiceImpl implements RuntimeLogRetentionServiceShape {
        constructor(
            private readonly options: RuntimeLogRetentionServiceOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private leaseMs(): number {
            const configured =
                this.options.leaseMs ?? RUNTIME_LOG_RETENTION_LEASE_MS
            return Number.isSafeInteger(configured) && configured > 0
                ? configured
                : RUNTIME_LOG_RETENTION_LEASE_MS
        }

        private ownerId(): string {
            return this.options.leaseOwner?.() ?? randomUUID()
        }

        private batchSize(value: number | undefined): number {
            if (value !== undefined) return value
            const configured =
                this.options.batchSize ??
                RUNTIME_LOG_RETENTION_DEFAULT_BATCH_SIZE
            return Math.min(
                RUNTIME_LOG_RETENTION_MAX_BATCH_SIZE,
                Math.max(1, Math.trunc(configured))
            )
        }

        private maxBatches(value: number | undefined): number {
            if (value !== undefined) return value
            const configured =
                this.options.maxBatches ??
                RUNTIME_LOG_RETENTION_DEFAULT_MAX_BATCHES
            return Math.min(
                RUNTIME_LOG_RETENTION_MAX_MAX_BATCHES,
                Math.max(1, Math.trunc(configured))
            )
        }

        listPolicies(): ReturnType<
            RuntimeLogRetentionServiceShape['listPolicies']
        > {
            return Effect.gen(function* () {
                const repository = yield* RuntimeLogRetentionRepository
                const rows = yield* repository.listPolicies(
                    currentOrganizationId()
                )
                return { items: rows.map(toPolicyView) }
            })
        }

        getPolicy(
            id: string
        ): ReturnType<RuntimeLogRetentionServiceShape['getPolicy']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeLogRetentionRepository
                const row = yield* repository.getPolicy(
                    currentOrganizationId(),
                    id
                )
                if (row === null) {
                    return yield* new RuntimeLogRetentionPolicyNotFoundError({
                        policyId: id,
                        scopeKey: null,
                    })
                }
                return toPolicyView(row)
            })
        }

        upsertPolicy(
            input: RetentionPolicyInput,
            actorId: string
        ): ReturnType<RuntimeLogRetentionServiceShape['upsertPolicy']> {
            return Effect.gen({ self: this }, function* () {
                const validation = validateRetentionPolicyInput(input)
                if (!validation.ok) {
                    return yield* new RuntimeLogRetentionPolicyValidationError({
                        reason: validation.error,
                    })
                }
                const repository = yield* RuntimeLogRetentionRepository
                const organizationId = currentOrganizationId()
                const value = validation.value
                const scope: RetentionScope = {
                    organizationId,
                    projectId: value.projectId,
                    serviceId: value.serviceId,
                }
                const row = yield* repository.upsertPolicy({
                    organizationId,
                    projectId: value.projectId,
                    serviceId: value.serviceId,
                    scopeKey: retentionScopeKey(scope),
                    name: value.name,
                    enabled: value.enabled,
                    retentionDays: value.retentionDays,
                    maxBytes: value.maxBytes,
                    maxEntries: value.maxEntries,
                    archiveBeforeDelete: value.archiveBeforeDelete,
                    actorId: actorId.trim() === '' ? 'system' : actorId.trim(),
                    now: this.now(),
                })
                return toPolicyView(row)
            })
        }

        deletePolicy(
            id: string
        ): ReturnType<RuntimeLogRetentionServiceShape['deletePolicy']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeLogRetentionRepository
                const deleted = yield* repository.deletePolicy(
                    currentOrganizationId(),
                    id
                )
                if (deleted === null) {
                    return yield* new RuntimeLogRetentionPolicyNotFoundError({
                        policyId: id,
                        scopeKey: null,
                    })
                }
                return { deleted: true as const }
            })
        }

        status(): ReturnType<RuntimeLogRetentionServiceShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeLogRetentionRepository
                const archive = yield* RuntimeLogArchivePort
                const organizationId = currentOrganizationId()
                yield* repository.listPolicies(organizationId)
                const runs = yield* repository.listRuns(organizationId, {
                    limit: 20,
                })
                const archiveStatus = yield* archive.status()
                const views = runs.map(toRunView)
                return {
                    generatedAt: this.now().toISOString(),
                    archive: {
                        available: archiveStatus.available,
                        dependency: archiveStatus.dependency,
                        manualPath: archiveStatus.manualPath,
                        detail: archiveStatus.detail,
                    },
                    lastRun: views[0] ?? null,
                    lastRuns: views,
                }
            })
        }

        listRuns(
            query: RetentionRunListQuery
        ): ReturnType<RuntimeLogRetentionServiceShape['listRuns']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeLogRetentionRepository
                const rows = yield* repository.listRuns(
                    currentOrganizationId(),
                    {
                        ...(query.policyId === undefined
                            ? {}
                            : { policyId: query.policyId }),
                        limit: query.limit,
                    }
                )
                return { items: rows.map(toRunView) }
            })
        }

        enforce(
            input: RuntimeLogRetentionEnforceInput
        ): ReturnType<RuntimeLogRetentionServiceShape['enforce']> {
            return Effect.gen({ self: this }, function* () {
                const limitError = validateRunLimit(
                    input.batchSize,
                    input.maxBatches
                )
                if (limitError !== null) {
                    return yield* new RuntimeLogRetentionValidationError({
                        reason: limitError,
                    })
                }
                const repository = yield* RuntimeLogRetentionRepository
                const organizationId = currentOrganizationId()
                const policies = yield* repository.listPolicies(organizationId)
                const dryRun =
                    input.dryRun === true || input.trigger === 'dry_run'
                const trigger: RetentionTrigger = dryRun
                    ? 'dry_run'
                    : input.trigger === 'scheduled'
                      ? 'scheduled'
                      : 'manual'

                let policy: RuntimeLogRetentionPolicyRow | null
                if (input.policyId !== undefined) {
                    policy =
                        policies.find(
                            (candidate) => candidate.id === input.policyId
                        ) ?? null
                    if (policy === null) {
                        return yield* new RuntimeLogRetentionPolicyNotFoundError(
                            { policyId: input.policyId, scopeKey: null }
                        )
                    }
                } else {
                    const scopeKey = retentionScopeKey({
                        organizationId,
                        projectId:
                            input.scope?.projectId ?? input.projectId ?? null,
                        serviceId:
                            input.scope?.serviceId ?? input.serviceId ?? null,
                    })
                    policy =
                        policies.find(
                            (candidate) => candidate.scopeKey === scopeKey
                        ) ?? null
                    if (policy === null) {
                        return yield* new RuntimeLogRetentionPolicyNotFoundError(
                            { policyId: null, scopeKey }
                        )
                    }
                }

                return yield* this.runPolicy(policy, policies, {
                    trigger,
                    dryRun,
                    actorId: input.actorId ?? null,
                    batchSize: input.batchSize,
                    maxBatches: input.maxBatches,
                })
            })
        }

        enforceScheduled(): ReturnType<
            RuntimeLogRetentionServiceShape['enforceScheduled']
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeLogRetentionRepository
                const policies =
                    yield* repository.listEnabledPoliciesForScheduled(
                        RUNTIME_LOG_RETENTION_SCHEDULED_POLICY_LIMIT
                    )
                const runs: RetentionRun[] = []
                for (const policy of policies) {
                    if (!policy.enabled) continue
                    const all = yield* Effect.result(
                        repository.listPolicies(policy.organizationId)
                    )
                    if (Result.isFailure(all)) {
                        yield* Effect.logWarning(
                            `Runtime-log retention scheduled skipped ${policy.scopeKey}: organization policy read failed`
                        )
                        continue
                    }
                    const attempted = yield* Effect.result(
                        this.runPolicy(policy, all.success, {
                            trigger: 'scheduled',
                            dryRun: false,
                            actorId: null,
                        })
                    )
                    if (Result.isFailure(attempted)) {
                        yield* Effect.logWarning(
                            `Runtime-log retention scheduled enforcement failed for ${policy.scopeKey}: ${messageOf(attempted.failure)}`
                        )
                        continue
                    }
                    runs.push(attempted.success)
                }
                return { runs }
            })
        }

        private estimateEligible(
            repository: RuntimeLogRetentionRepositoryShape,
            inspection: Extract<StoredPolicyInspection, { kind: 'active' }>,
            scope: RetentionScope,
            exclusions: readonly ScopeExclusion[],
            cutoff: Date | null
        ): Effect.Effect<
            { readonly rows: number; readonly bytes: number },
            StorageFailure,
            DatabasePort
        > {
            return Effect.gen(function* () {
                const usage = yield* repository.measureScope({
                    policyScope: scope,
                    exclusions,
                })
                const age =
                    cutoff === null
                        ? { entries: 0, bytes: 0 }
                        : yield* repository.estimateAgeEligible({
                              policyScope: scope,
                              cutoff,
                              exclusions,
                          })
                const remainingEntries = Math.max(
                    0,
                    usage.entries - age.entries
                )
                const remainingBytes = Math.max(0, usage.bytes - age.bytes)
                const entriesOver =
                    inspection.maxEntries === null
                        ? 0
                        : Math.max(0, remainingEntries - inspection.maxEntries)
                const bytesOver =
                    inspection.maxBytes === null
                        ? 0
                        : Math.max(0, remainingBytes - inspection.maxBytes)
                return {
                    rows:
                        age.entries +
                        Math.max(entriesOver, bytesOver > 0 ? 1 : 0),
                    bytes: age.bytes + bytesOver,
                }
            })
        }

        private runPolicy(
            policy: RuntimeLogRetentionPolicyRow,
            allPolicies: readonly RuntimeLogRetentionPolicyRow[],
            input: {
                readonly trigger: RetentionTrigger
                readonly dryRun: boolean
                readonly actorId: string | null
                readonly batchSize?: number | undefined
                readonly maxBatches?: number | undefined
            }
        ): Effect.Effect<
            RetentionRun,
            RuntimeLogRetentionEnforcementError,
            RuntimeLogRetentionServiceRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeLogRetentionRepository
                const archive = yield* RuntimeLogArchivePort
                const startedAt = this.now()
                const scope: RetentionScope = retentionScopeOfPolicy(policy)
                const scopeKey = retentionScopeKey(scope)
                const trigger: RetentionTrigger = input.dryRun
                    ? 'dry_run'
                    : input.trigger === 'dry_run'
                      ? 'dry_run'
                      : input.trigger === 'scheduled'
                        ? 'scheduled'
                        : 'manual'
                const dryRun = trigger === 'dry_run'
                const actorId = input.actorId
                const base = {
                    policyId: policy.id,
                    organizationId: policy.organizationId,
                    projectId: policy.projectId,
                    serviceId: policy.serviceId,
                    scopeKey,
                    trigger,
                    dryRun,
                    actorId,
                } as const

                const inspection = inspectStoredPolicy(policy)
                if (inspection.kind === 'invalid') {
                    const run = yield* repository.createRun({
                        ...base,
                        status: 'failed',
                        cutoff: null,
                        eligible: ZERO,
                        eligibleBytes: ZERO,
                        deleted: ZERO,
                        archived: ZERO,
                        batches: ZERO,
                        checkpoint: null,
                        error: inspection.error,
                        refusalCode: 'retention_policy_invalid',
                        dependency: null,
                        notChecked: [],
                        startedAt,
                        finishedAt: this.now(),
                    })
                    return yield* new RuntimeLogRetentionPolicyInvalidError({
                        policyId: policy.id,
                        reason: inspection.error,
                        runId: run.id,
                    })
                }
                if (inspection.kind === 'disabled') {
                    const run = yield* repository.createRun({
                        ...base,
                        status: 'succeeded',
                        cutoff: null,
                        eligible: ZERO,
                        eligibleBytes: ZERO,
                        deleted: ZERO,
                        archived: ZERO,
                        batches: ZERO,
                        checkpoint: null,
                        error: null,
                        refusalCode: null,
                        dependency: null,
                        notChecked: [],
                        startedAt,
                        finishedAt: this.now(),
                    })
                    return toRunView(run)
                }

                const exclusions = scopeExclusionsFor(policy, allPolicies)
                const cutoff = computeRetentionCutoff(
                    inspection.retentionDays,
                    startedAt
                )
                const batchSize = this.batchSize(input.batchSize)
                const maxBatches = this.maxBatches(input.maxBatches)
                const owner = this.ownerId()
                const leaseExpiresAt = new Date(
                    startedAt.getTime() + this.leaseMs()
                )
                const claimed = yield* repository.claimLease({
                    scopeKey,
                    organizationId: policy.organizationId,
                    projectId: policy.projectId,
                    serviceId: policy.serviceId,
                    owner,
                    now: startedAt,
                    leaseExpiresAt,
                })
                if (claimed === null) {
                    const state = yield* repository.getState(scopeKey)
                    return yield* new RuntimeLogRetentionRunInProgressError({
                        scopeKey,
                        leaseOwner: state?.leaseOwner ?? null,
                        leaseExpiresAt:
                            state?.leaseExpiresAt === null ||
                            state?.leaseExpiresAt === undefined
                                ? null
                                : state.leaseExpiresAt.toISOString(),
                    })
                }

                const claimedCursor = cursorOfState(claimed)
                const initialCheckpoint = checkpointOfCursor(claimedCursor)
                const progress: Progress = {
                    eligible: 0,
                    eligibleBytes: 0,
                    deleted: 0,
                    archived: 0,
                    batches: 0,
                    cursor: claimedCursor,
                    lastCheckpoint: initialCheckpoint,
                }
                const state: {
                    run: RuntimeLogRetentionRunRow | null
                    finalized: boolean
                } = { run: null, finalized: false }

                const release = () =>
                    Effect.exit(
                        repository.releaseLease({
                            scopeKey,
                            owner,
                            now: this.now(),
                        })
                    ).pipe(Effect.asVoid)

                const finalize = (
                    patch: Parameters<
                        RuntimeLogRetentionRepositoryShape['finishRun']
                    >[2]
                ): Effect.Effect<
                    | {
                          readonly ok: true
                          readonly row: RuntimeLogRetentionRunRow | null
                          readonly cause: null
                      }
                    | {
                          readonly ok: false
                          readonly row: RuntimeLogRetentionRunRow | null
                          readonly cause: Cause.Cause<unknown>
                      },
                    never,
                    DatabasePort
                > =>
                    Effect.gen({ self: this }, function* () {
                        if (state.finalized || state.run === null) {
                            return {
                                ok: true as const,
                                row: state.run,
                                cause: null,
                            }
                        }
                        const runId = state.run.id
                        const attempted = yield* Effect.exit(
                            repository.finishRun(
                                runId,
                                policy.organizationId,
                                patch
                            )
                        )
                        if (
                            Exit.isSuccess(attempted) &&
                            attempted.value !== null
                        ) {
                            state.finalized = true
                            state.run = attempted.value
                            return {
                                ok: true as const,
                                row: state.run,
                                cause: null,
                            }
                        }
                        const failureCause = Exit.isSuccess(attempted)
                            ? Cause.die(
                                  new Error('finishRun returned no run row')
                              )
                            : attempted.cause
                        yield* Effect.logWarning(
                            `Runtime-log retention run ${runId} could not record ${patch.status}: ${messageOf(Cause.squash(failureCause))}`
                        )
                        if (patch.status !== 'failed') {
                            const fallbackPatch: Parameters<
                                RuntimeLogRetentionRepositoryShape['finishRun']
                            >[2] = {
                                status: 'failed',
                                cutoff: patch.cutoff,
                                eligible: progress.eligible,
                                eligibleBytes: progress.eligibleBytes,
                                deleted: progress.deleted,
                                archived: progress.archived,
                                batches: progress.batches,
                                checkpoint: progress.lastCheckpoint,
                                error: `retention_run_finalize_failed: ${messageOf(Cause.squash(failureCause))}`.slice(
                                    0,
                                    1000
                                ),
                                refusalCode:
                                    patch.refusalCode ??
                                    'retention_run_finalize_failed',
                                dependency: patch.dependency,
                                ...(patch.notChecked === undefined
                                    ? {}
                                    : { notChecked: patch.notChecked }),
                                finishedAt: this.now(),
                            }
                            const fallback = yield* Effect.exit(
                                repository.finishRun(
                                    runId,
                                    policy.organizationId,
                                    fallbackPatch
                                )
                            )
                            if (
                                Exit.isSuccess(fallback) &&
                                fallback.value !== null
                            ) {
                                state.finalized = true
                                state.run = fallback.value
                                return {
                                    ok: false as const,
                                    row: state.run,
                                    cause: failureCause,
                                }
                            }
                        }
                        return {
                            ok: false as const,
                            row: null,
                            cause: failureCause,
                        }
                    })

                const work = Effect.gen({ self: this }, function* () {
                    const run = yield* repository.createRun({
                        ...base,
                        status: 'running',
                        cutoff,
                        eligible: ZERO,
                        eligibleBytes: ZERO,
                        deleted: ZERO,
                        archived: ZERO,
                        batches: ZERO,
                        checkpoint: initialCheckpoint,
                        error: null,
                        refusalCode: null,
                        dependency: null,
                        notChecked: [],
                        startedAt,
                        finishedAt: null,
                    })
                    state.run = run

                    if (!dryRun && inspection.archiveBeforeDelete) {
                        const archiveStatus = yield* archive.status()
                        if (!archiveStatus.available) {
                            const manualPath =
                                archiveStatus.manualPath.trim() === ''
                                    ? RUNTIME_LOG_ARCHIVE_MANUAL_PATH
                                    : archiveStatus.manualPath
                            const reason =
                                archiveStatus.detail.trim() === ''
                                    ? 'archive sink is not configured'
                                    : archiveStatus.detail
                            const error = `retention_archive_unavailable: dependency ${RUNTIME_LOG_ARCHIVE_DEPENDENCY} is unavailable (${reason}). Manual path: ${manualPath}`
                            yield* finalize({
                                status: 'refused',
                                cutoff,
                                eligible: 0,
                                eligibleBytes: 0,
                                deleted: 0,
                                archived: 0,
                                batches: 0,
                                checkpoint: initialCheckpoint,
                                error,
                                refusalCode: 'retention_archive_unavailable',
                                dependency: RUNTIME_LOG_ARCHIVE_DEPENDENCY,
                                finishedAt: this.now(),
                            })
                            return yield* new RuntimeLogRetentionArchiveUnavailableError(
                                {
                                    runId: run.id,
                                    dependency: RUNTIME_LOG_ARCHIVE_DEPENDENCY,
                                    manualPath,
                                    reason,
                                }
                            )
                        }
                    }

                    if (dryRun) {
                        const estimate = yield* this.estimateEligible(
                            repository,
                            inspection,
                            scope,
                            exclusions,
                            cutoff
                        )
                        const recorded = yield* finalize({
                            status: 'succeeded',
                            cutoff,
                            eligible: estimate.rows,
                            eligibleBytes: estimate.bytes,
                            deleted: 0,
                            archived: 0,
                            batches: 0,
                            checkpoint: initialCheckpoint,
                            error: null,
                            refusalCode: null,
                            dependency: null,
                            finishedAt: this.now(),
                        })
                        if (!recorded.ok) {
                            return yield* Effect.failCause(recorded.cause)
                        }
                        return toRunView(recorded.row ?? run)
                    }

                    const attemptedWork = yield* Effect.result(
                        this.executeBatches({
                            repository,
                            archive,
                            inspection,
                            scope,
                            scopeKey,
                            exclusions,
                            cutoff,
                            owner,
                            batchSize,
                            maxBatches,
                            progress,
                        })
                    )
                    if (Result.isFailure(attemptedWork)) {
                        return yield* attemptedWork.failure
                    }
                    const outcome = attemptedWork.success
                    if (outcome.kind === 'lease_lost') {
                        const error = `retention_lease_lost: scope ${scopeKey} lease was lost (${outcome.reason})`
                        yield* finalize({
                            status: 'failed',
                            cutoff,
                            eligible: progress.eligible,
                            eligibleBytes: progress.eligibleBytes,
                            deleted: progress.deleted,
                            archived: progress.archived,
                            batches: progress.batches,
                            checkpoint: progress.lastCheckpoint,
                            error: error.slice(0, 1000),
                            refusalCode: 'retention_lease_lost',
                            dependency: null,
                            finishedAt: this.now(),
                        })
                        return yield* new RuntimeLogRetentionLeaseLostError({
                            scopeKey,
                            runId: run.id,
                            reason: outcome.reason,
                        })
                    }
                    if (outcome.kind === 'archive_failed') {
                        const manualPath =
                            outcome.manualPath.trim() === ''
                                ? RUNTIME_LOG_ARCHIVE_MANUAL_PATH
                                : outcome.manualPath
                        const detail =
                            outcome.detail.trim() === ''
                                ? ''
                                : ` (${outcome.detail})`
                        const error = `retention_archive_unavailable: dependency ${RUNTIME_LOG_ARCHIVE_DEPENDENCY} failed${detail}: ${outcome.reason}. Manual path: ${manualPath}`
                        yield* finalize({
                            status: 'failed',
                            cutoff,
                            eligible: progress.eligible,
                            eligibleBytes: progress.eligibleBytes,
                            deleted: progress.deleted,
                            archived: progress.archived,
                            batches: progress.batches,
                            checkpoint: progress.lastCheckpoint,
                            error: error.slice(0, 1000),
                            refusalCode: 'retention_archive_unavailable',
                            dependency: RUNTIME_LOG_ARCHIVE_DEPENDENCY,
                            finishedAt: this.now(),
                        })
                        return yield* new RuntimeLogRetentionArchiveUnavailableError(
                            {
                                runId: run.id,
                                dependency: RUNTIME_LOG_ARCHIVE_DEPENDENCY,
                                manualPath,
                                reason: outcome.reason,
                            }
                        )
                    }
                    if (outcome.kind === 'partial') {
                        const recorded = yield* finalize({
                            status: 'partial',
                            cutoff,
                            eligible: progress.eligible,
                            eligibleBytes: progress.eligibleBytes,
                            deleted: progress.deleted,
                            archived: progress.archived,
                            batches: progress.batches,
                            checkpoint: progress.lastCheckpoint,
                            error: null,
                            refusalCode: null,
                            dependency: null,
                            finishedAt: this.now(),
                        })
                        if (!recorded.ok) {
                            return yield* Effect.failCause(recorded.cause)
                        }
                        return toRunView(recorded.row ?? run)
                    }

                    const cleared = yield* repository.clearCheckpoint({
                        scopeKey,
                        owner,
                        now: this.now(),
                    })
                    if (cleared === null) {
                        const error = `retention_lease_lost: scope ${scopeKey} lease was lost before completion`
                        yield* finalize({
                            status: 'failed',
                            cutoff,
                            eligible: progress.eligible,
                            eligibleBytes: progress.eligibleBytes,
                            deleted: progress.deleted,
                            archived: progress.archived,
                            batches: progress.batches,
                            checkpoint: progress.lastCheckpoint,
                            error: error.slice(0, 1000),
                            refusalCode: 'retention_lease_lost',
                            dependency: null,
                            finishedAt: this.now(),
                        })
                        return yield* new RuntimeLogRetentionLeaseLostError({
                            scopeKey,
                            runId: run.id,
                            reason: 'lease was lost before completion',
                        })
                    }
                    const recorded = yield* finalize({
                        status: 'succeeded',
                        cutoff,
                        eligible: progress.eligible,
                        eligibleBytes: progress.eligibleBytes,
                        deleted: progress.deleted,
                        archived: progress.archived,
                        batches: progress.batches,
                        checkpoint: null,
                        error: null,
                        refusalCode: null,
                        dependency: null,
                        finishedAt: this.now(),
                    })
                    if (!recorded.ok) {
                        return yield* Effect.failCause(recorded.cause)
                    }
                    return toRunView(recorded.row ?? run)
                })

                const executed = yield* Effect.exit(
                    work.pipe(Effect.ensuring(release()))
                )
                if (Exit.isSuccess(executed)) {
                    return executed.value
                }
                const cause = executed.cause
                if (!state.finalized && state.run !== null) {
                    const failure = Cause.squash(cause)
                    const recorded = yield* finalize({
                        status: 'failed',
                        cutoff,
                        eligible: progress.eligible,
                        eligibleBytes: progress.eligibleBytes,
                        deleted: progress.deleted,
                        archived: progress.archived,
                        batches: progress.batches,
                        checkpoint: progress.lastCheckpoint,
                        error: messageOf(failure).slice(0, 1000),
                        refusalCode: null,
                        dependency: null,
                        finishedAt: this.now(),
                    })
                    if (!recorded.ok) {
                        yield* Effect.logWarning(
                            `Runtime-log retention could not finalize failed run ${state.run.id}: ${messageOf(Cause.squash(recorded.cause))}`
                        )
                    }
                }
                return yield* Effect.failCause(
                    cause as Cause.Cause<RuntimeLogRetentionEnforcementError>
                )
            })
        }

        private archiveSelected(
            archive: RuntimeLogArchivePortShape,
            rows: readonly RuntimeLogRow[],
            archiveBeforeDelete: boolean
        ): Effect.Effect<
            | { readonly ok: true }
            | {
                  readonly ok: false
                  readonly reason: string
                  readonly detail: string
                  readonly manualPath: string
              }
        > {
            if (!archiveBeforeDelete) return Effect.succeed({ ok: true })
            return Effect.result(
                archive.append(rows.map(toArchiveRecord))
            ).pipe(
                Effect.map((result) => {
                    if (Result.isSuccess(result)) return { ok: true as const }
                    return {
                        ok: false as const,
                        reason: result.failure.reason,
                        detail: '',
                        manualPath: RUNTIME_LOG_ARCHIVE_MANUAL_PATH,
                    }
                })
            )
        }

        private executeBatches(args: {
            readonly repository: RuntimeLogRetentionRepositoryShape
            readonly archive: RuntimeLogArchivePortShape
            readonly inspection: Extract<
                StoredPolicyInspection,
                { kind: 'active' }
            >
            readonly scope: RetentionScope
            readonly scopeKey: string
            readonly exclusions: readonly ScopeExclusion[]
            readonly cutoff: Date | null
            readonly owner: string
            readonly batchSize: number
            readonly maxBatches: number
            readonly progress: Progress
        }): Effect.Effect<BatchOutcome, StorageFailure, DatabasePort> {
            const {
                repository,
                archive,
                inspection,
                scope,
                scopeKey,
                exclusions,
                cutoff,
                owner,
                batchSize,
                maxBatches,
                progress,
            } = args
            const archiveBeforeDelete = inspection.archiveBeforeDelete
            const clock = () => this.now()
            const leaseMs = () => this.leaseMs()
            const archiveSelected = (
                target: RuntimeLogArchivePortShape,
                rows: readonly RuntimeLogRow[],
                archive: boolean
            ) => this.archiveSelected(target, rows, archive)
            return Effect.gen(function* () {
                const ensureLease = () =>
                    Effect.gen(function* () {
                        const now = clock()
                        const renewed = yield* repository.renewLease({
                            scopeKey,
                            owner,
                            now,
                            leaseExpiresAt: new Date(now.getTime() + leaseMs()),
                        })
                        return renewed !== null
                    })
                const advance = (last: RuntimeLogRow) =>
                    Effect.gen(function* () {
                        const written = yield* repository.writeCheckpoint({
                            scopeKey,
                            owner,
                            cursorOccurredAt: last.occurredAt,
                            cursorId: last.id,
                            now: clock(),
                        })
                        if (written === null) return false
                        progress.cursor = {
                            occurredAt: last.occurredAt,
                            id: last.id,
                        }
                        progress.lastCheckpoint = {
                            cursorOccurredAt: last.occurredAt.toISOString(),
                            cursorId: last.id,
                        }
                        return true
                    })

                if (cutoff !== null) {
                    let hasMoreAge = false
                    while (progress.batches < maxBatches) {
                        if (!(yield* ensureLease())) {
                            return {
                                kind: 'lease_lost' as const,
                                reason: 'lease was lost before selecting the next batch',
                            }
                        }
                        const batch = yield* repository.selectBatch({
                            policyScope: scope,
                            cutoff,
                            cursor: progress.cursor,
                            limit: batchSize,
                            exclusions,
                        })
                        if (batch.rows.length === 0) {
                            hasMoreAge = false
                            break
                        }
                        const selected = batch.rows
                        progress.eligible += selected.length
                        progress.eligibleBytes += sumMessageBytes(selected)
                        const archived = yield* archiveSelected(
                            archive,
                            selected,
                            archiveBeforeDelete
                        )
                        if (!archived.ok) {
                            return {
                                kind: 'archive_failed' as const,
                                reason: archived.reason,
                                detail: archived.detail,
                                manualPath: archived.manualPath,
                            }
                        }
                        if (archiveBeforeDelete) {
                            progress.archived += selected.length
                        }
                        if (!(yield* ensureLease())) {
                            return {
                                kind: 'lease_lost' as const,
                                reason: 'lease was lost before deleting the selected batch',
                            }
                        }
                        const deleted = yield* repository.deleteBatch({
                            policyScope: scope,
                            cutoff,
                            ids: selected.map((row) => row.id),
                            exclusions,
                        })
                        progress.deleted += deleted.deleted
                        progress.batches += 1
                        const last = selected[selected.length - 1]
                        if (last === undefined) break
                        if (!(yield* advance(last))) {
                            return {
                                kind: 'lease_lost' as const,
                                reason: 'checkpoint write was rejected because lease ownership was lost',
                            }
                        }
                        if (!batch.hasMore) {
                            hasMoreAge = false
                            break
                        }
                        hasMoreAge = true
                    }
                    if (progress.batches >= maxBatches && hasMoreAge) {
                        return { kind: 'partial' as const }
                    }
                }

                if (
                    inspection.maxEntries !== null ||
                    inspection.maxBytes !== null
                ) {
                    let usage = yield* repository.measureScope({
                        policyScope: scope,
                        exclusions,
                    })
                    while (usage.entries > 0 || usage.bytes > 0) {
                        const overEntries =
                            inspection.maxEntries === null
                                ? 0
                                : Math.max(
                                      0,
                                      usage.entries - inspection.maxEntries
                                  )
                        const overBytes =
                            inspection.maxBytes === null
                                ? 0
                                : Math.max(0, usage.bytes - inspection.maxBytes)
                        if (overEntries === 0 && overBytes === 0) break
                        if (progress.batches >= maxBatches) {
                            return { kind: 'partial' as const }
                        }
                        if (!(yield* ensureLease())) {
                            return {
                                kind: 'lease_lost' as const,
                                reason: 'lease was lost before selecting the next trim batch',
                            }
                        }
                        const batch = yield* repository.selectBatch({
                            policyScope: scope,
                            cutoff: null,
                            cursor: progress.cursor,
                            limit: batchSize,
                            exclusions,
                        })
                        if (batch.rows.length === 0) break
                        let prefixCount = 0
                        let prefixBytes = 0
                        for (const row of batch.rows) {
                            prefixCount += 1
                            prefixBytes += messageByteLength(row.message)
                            if (
                                prefixCount >= overEntries &&
                                prefixBytes >= overBytes
                            ) {
                                break
                            }
                        }
                        const selected = batch.rows.slice(0, prefixCount)
                        if (selected.length === 0) break
                        progress.eligible += selected.length
                        progress.eligibleBytes += prefixBytes
                        const archived = yield* archiveSelected(
                            archive,
                            selected,
                            archiveBeforeDelete
                        )
                        if (!archived.ok) {
                            return {
                                kind: 'archive_failed' as const,
                                reason: archived.reason,
                                detail: archived.detail,
                                manualPath: archived.manualPath,
                            }
                        }
                        if (archiveBeforeDelete) {
                            progress.archived += selected.length
                        }
                        if (!(yield* ensureLease())) {
                            return {
                                kind: 'lease_lost' as const,
                                reason: 'lease was lost before deleting the trim batch',
                            }
                        }
                        const deleted = yield* repository.deleteBatch({
                            policyScope: scope,
                            cutoff: null,
                            ids: selected.map((row) => row.id),
                            exclusions,
                        })
                        progress.deleted += deleted.deleted
                        progress.batches += 1
                        const last = selected[selected.length - 1]
                        if (last === undefined) break
                        if (!(yield* advance(last))) {
                            return {
                                kind: 'lease_lost' as const,
                                reason: 'checkpoint write was rejected because lease ownership was lost',
                            }
                        }
                        usage = {
                            entries: Math.max(
                                0,
                                usage.entries - selected.length
                            ),
                            bytes: Math.max(0, usage.bytes - prefixBytes),
                        }
                    }
                }
                return { kind: 'done' as const }
            })
        }
    }
}
