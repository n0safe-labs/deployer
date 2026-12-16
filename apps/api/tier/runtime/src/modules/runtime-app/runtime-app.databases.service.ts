import { Cause, Context, Effect, Result } from 'effect'

import type { DockerEngine } from '@deployer/docker'
import {
    runtimeDatabaseBranchCreateInputSchema,
    type RuntimeDatabaseBinding,
    type RuntimeDatabaseBranch,
    type RuntimeDatabaseBranchCreateInput,
    type RuntimeDatabaseBranchMode,
    type RuntimeDatabaseBranchStatus,
    type RuntimeDatabaseBranchesList,
    type RuntimeDatabaseConnectionHelper,
    type RuntimeDatabaseRotate,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import type {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../core/database/runtime-db'
import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../core/runtime.errors'
import type { DatabaseOperationStore } from '../database/repositories/database-operation.repository'
import type { ManagedDatabaseStore } from '../database/repositories/managed-database.repository'
import { ManagedDatabaseLifecycleService } from '../database/services/managed-database-lifecycle/managed-database-lifecycle.service'
import { ManagedDatabaseService } from '../database/services/managed-database/managed-database.service'
import type { PitrService } from '../database/services/pitr/pitr.service'
import { DatabaseBranchStore } from '../deployment/database/repositories/database-branch.repository'
import { DatabaseBranchService } from '../deployment/database/services/database-branch.service'
import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import {
    RuntimeAppG03Repository,
    recordRuntimeAppG03Audit,
} from './runtime-app.g03.repository'
import {
    RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD,
    branchOwnedByWorkload,
    databaseCredentialRef,
    databaseHostForRow,
    extractBranchIssueCode,
    isEngineUnsupportedReason,
    isProviderUnavailableReason,
    isWorkloadBranchUsable,
    safeServiceMessage,
    sanitizeBranchMetadata,
    selectWorkloadDatabase,
    toRuntimeDatabaseBinding,
    validateWorkloadBranchCreate,
    workloadBranchOwner,
    workloadBranchQuotaExceeded,
    type WorkloadDatabaseSelection,
    type WorkloadManagedDatabaseRow,
} from './runtime-app.g03.rules'
export type RuntimeAppDatabasesServiceOptions = {
    readonly now?: () => Date
}

export type RuntimeAppDatabasesRequirements =
    | RuntimeAppG03Repository
    | ManagedDatabaseService
    | ManagedDatabaseLifecycleService
    | ManagedDatabaseStore
    | DatabaseOperationStore
    | DatabaseBranchService
    | DatabaseBranchStore
    | PitrService
    | DockerEngine
    | PlatformSecret
    | RuntimeDatabasePort
    | RuntimeDb

export type RuntimeAppDatabasesServiceShape = {
    readonly databasesList: (claims: WorkloadAssertionClaims) => Effect.Effect<
        {
            readonly serviceId: string
            readonly deploymentId: string
            readonly environment: string
            readonly databases: RuntimeDatabaseBinding[]
            readonly generatedAt: string
        },
        RuntimeAppG03ServiceError,
        RuntimeAppDatabasesRequirements
    >
    readonly connectionHelper: (
        claims: WorkloadAssertionClaims,
        input: { readonly databaseId?: string | undefined }
    ) => Effect.Effect<
        RuntimeDatabaseConnectionHelper,
        RuntimeAppG03ServiceError,
        RuntimeAppDatabasesRequirements
    >
    readonly rotateCredentials: (
        claims: WorkloadAssertionClaims,
        input: { readonly databaseId?: string | undefined }
    ) => Effect.Effect<
        RuntimeDatabaseRotate,
        RuntimeAppG03ServiceError,
        RuntimeAppDatabasesRequirements
    >
    readonly branchesList: (
        claims: WorkloadAssertionClaims,
        query: {
            readonly sourceDatabaseId?: string | undefined
            readonly status?: RuntimeDatabaseBranchStatus | undefined
            readonly limit?: number | undefined
        }
    ) => Effect.Effect<
        RuntimeDatabaseBranchesList,
        RuntimeAppG03ServiceError,
        RuntimeAppDatabasesRequirements
    >
    readonly branchCreate: (
        claims: WorkloadAssertionClaims,
        input: RuntimeDatabaseBranchCreateInput
    ) => Effect.Effect<
        RuntimeDatabaseBranch,
        RuntimeAppG03ServiceError,
        RuntimeAppDatabasesRequirements
    >
    readonly branchDelete: (
        claims: WorkloadAssertionClaims,
        branchId: string
    ) => Effect.Effect<
        {
            readonly deleted: true
            readonly branchId: string
            readonly message: string
        },
        RuntimeAppG03ServiceError,
        RuntimeAppDatabasesRequirements
    >
    readonly expireWorkloadBranches: (
        claims: WorkloadAssertionClaims,
        input?: {
            readonly sourceDatabaseId?: string | undefined
            readonly now?: Date | undefined
        }
    ) => Effect.Effect<
        {
            readonly sourceDatabaseId: string | null
            readonly checked: number
            readonly expired: number
            readonly failed: number
        },
        RuntimeAppG03ServiceError,
        RuntimeAppDatabasesRequirements
    >
}

type BranchViewLike = {
    readonly id: string
    readonly sourceDatabaseId: string
    readonly name: string
    readonly databaseName: string
    readonly engine: string
    readonly mode: string
    readonly status: string
    readonly usable: boolean
    readonly expiresAt: Date | null
    readonly createdBy: string | null
    readonly lastError: string | null
    readonly metadata: Record<string, unknown> | null
    readonly connection: {
        readonly engine: string
        readonly host: string
        readonly port: number
        readonly database: string
        readonly username: string
    } | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

/** Capture typed failures and defects alike so provider gaps map to typed 503s. */
function captureResult<A, E>(
    effect: Effect.Effect<A, E, any>
): Effect.Effect<Result.Result<A, E | unknown>, never, any> {
    return effect.pipe(
        Effect.map((value) => Result.succeed(value)),
        Effect.catchCause((cause) =>
            Effect.succeed(Result.fail(Cause.squash(cause) as E))
        )
    )
}

function attemptStore<T>(
    fn: () => Promise<T>,
    reason = 'database_store_unavailable'
): Effect.Effect<T, RuntimeAppG03UnavailableError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof RuntimeAppG03UnavailableError
                ? cause
                : new RuntimeAppG03UnavailableError(reason),
    })
}

function selectionError(
    selection: WorkloadDatabaseSelection
): RuntimeAppG03ServiceError | null {
    if (selection.ok) return null
    if (selection.code === 'invalid_argument') {
        return new RuntimeAppG03InvalidArgumentError(
            selection.reason,
            selection.message
        )
    }
    return new RuntimeAppG03NotFoundError(selection.reason, selection.message)
}

function toIso(value: Date | string | null, fallback: Date): string {
    if (value === null) return fallback.toISOString()
    const date = value instanceof Date ? value : new Date(value)
    return Number.isFinite(date.getTime())
        ? date.toISOString()
        : fallback.toISOString()
}

function toOptionalIso(value: Date | string | null): string | null {
    if (value === null) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

function toContractBranch(
    view: BranchViewLike,
    source: WorkloadManagedDatabaseRow,
    now: Date
): RuntimeDatabaseBranch {
    const expiresAt = view.expiresAt === null ? null : new Date(view.expiresAt)
    const expiresAtDate =
        expiresAt !== null && Number.isFinite(expiresAt.getTime())
            ? expiresAt
            : null
    const usable = isWorkloadBranchUsable(
        { status: view.status, expiresAt: expiresAtDate },
        now
    )
    const rawConnection = view.connection ?? null
    const connection =
        usable && rawConnection !== null
            ? {
                  engine: source.engine,
                  host: rawConnection.host,
                  port: rawConnection.port,
                  database: rawConnection.database,
                  username: rawConnection.username,
                  credentialRef: `managed-database-branch:${view.id}`,
              }
            : usable
              ? {
                    engine: source.engine,
                    host: databaseHostForRow(source),
                    port: source.port,
                    database: view.databaseName,
                    username: source.username,
                    credentialRef: `managed-database-branch:${view.id}`,
                }
              : null
    return {
        id: view.id,
        sourceDatabaseId: view.sourceDatabaseId,
        name: view.name,
        databaseName: view.databaseName,
        engine: source.engine,
        mode: view.mode as RuntimeDatabaseBranchMode,
        status: view.status as RuntimeDatabaseBranchStatus,
        usable,
        expiresAt: toOptionalIso(expiresAtDate),
        createdBy: view.createdBy ?? null,
        lastError: view.lastError ?? null,
        metadata: sanitizeBranchMetadata(view.metadata),
        connection,
        createdAt: toIso(view.createdAt, now),
        updatedAt: toIso(view.updatedAt, now),
    }
}

function mapBranchReadFailure(error: unknown): RuntimeAppG03ServiceError {
    if (error instanceof RuntimeNotFound) {
        return new RuntimeAppG03NotFoundError(
            'branch_not_found',
            'Database branch not found'
        )
    }
    if (error instanceof RuntimeInvalid) {
        if (isEngineUnsupportedReason(error.reason)) {
            return new RuntimeAppG03PreconditionError(
                'engine_unsupported',
                'Database branching is not supported for this engine'
            )
        }
        return new RuntimeAppG03PreconditionError(
            'branch_unavailable',
            safeServiceMessage(error.reason, 'Database branch is unavailable')
        )
    }
    if (error instanceof RuntimeConflict) {
        return new RuntimeAppG03UnavailableError(
            'database_store_unavailable',
            'The managed database store is unavailable'
        )
    }
    return new RuntimeAppG03UnavailableError(
        'provider_unavailable',
        'The database provider is unavailable'
    )
}

function mapConnectionHelperFailure(error: unknown): RuntimeAppG03ServiceError {
    if (error instanceof RuntimeNotFound) {
        return new RuntimeAppG03NotFoundError(
            'database_not_found',
            'Managed database not found'
        )
    }
    if (error instanceof RuntimeInvalid) {
        return new RuntimeAppG03PreconditionError(
            'database_not_ready',
            safeServiceMessage(
                error.reason,
                'Managed database is not ready for a connection helper'
            )
        )
    }
    if (error instanceof RuntimeConflict) {
        return new RuntimeAppG03UnavailableError(
            'database_store_unavailable',
            'The managed database store is unavailable'
        )
    }
    return new RuntimeAppG03UnavailableError(
        'provider_unavailable',
        'The database provider is unavailable'
    )
}

function mapRotateFailure(error: unknown): RuntimeAppG03ServiceError {
    if (error instanceof RuntimeNotFound) {
        return new RuntimeAppG03NotFoundError(
            'database_not_found',
            'Managed database not found'
        )
    }
    if (error instanceof RuntimeInvalid) {
        const reason = error.reason
        if (
            isEngineUnsupportedReason(reason) ||
            reason.includes('engine_unsupported')
        ) {
            return new RuntimeAppG03PreconditionError(
                'engine_unsupported',
                'Credential rotation is not supported for this database engine'
            )
        }
        if (
            /database_not_ready|no running task|not running|is provisioning/i.test(
                reason
            )
        ) {
            return new RuntimeAppG03PreconditionError(
                'database_not_ready',
                safeServiceMessage(
                    reason,
                    'Managed database is not ready for credential rotation'
                )
            )
        }
        return new RuntimeAppG03PreconditionError(
            'credential_rotation_failed',
            safeServiceMessage(reason, 'Credential rotation failed')
        )
    }
    if (error instanceof RuntimeConflict) {
        const reason = error.reason
        if (
            isEngineUnsupportedReason(reason) ||
            reason.includes('engine_unsupported')
        ) {
            return new RuntimeAppG03PreconditionError(
                'engine_unsupported',
                'Credential rotation is not supported for this database engine'
            )
        }
        if (
            /database_not_ready|no running task|not running|is provisioning/i.test(
                reason
            )
        ) {
            return new RuntimeAppG03PreconditionError(
                'database_not_ready',
                safeServiceMessage(
                    reason,
                    'Managed database is not ready for credential rotation'
                )
            )
        }
        return new RuntimeAppG03PreconditionError(
            'credential_rotation_failed',
            safeServiceMessage(reason, 'Credential rotation failed')
        )
    }
    return new RuntimeAppG03UnavailableError(
        'provider_unavailable',
        'The database provider is unavailable'
    )
}

function mapBranchCreateFailure(error: unknown): RuntimeAppG03ServiceError {
    if (error instanceof RuntimeNotFound) {
        if (/backup/i.test(error.reason)) {
            return new RuntimeAppG03NotFoundError(
                'backup_not_found',
                'Backup execution not found'
            )
        }
        return new RuntimeAppG03NotFoundError(
            'branch_not_found',
            'Database branch not found'
        )
    }
    if (error instanceof RuntimeInvalid) {
        const reason = error.reason
        if (
            isEngineUnsupportedReason(reason) ||
            reason.includes('engine_unsupported')
        ) {
            return new RuntimeAppG03PreconditionError(
                'engine_unsupported',
                'Database branching is not supported for this engine'
            )
        }
        if (
            reason.includes('branch_source_unsupported') ||
            /does not belong to the named project|clone must branch/i.test(
                reason
            )
        ) {
            return new RuntimeAppG03PreconditionError(
                'branch_source_unsupported',
                'This database source cannot be branched'
            )
        }
        const issue = extractBranchIssueCode(reason)
        if (issue === 'ttl_out_of_bounds') {
            return new RuntimeAppG03InvalidArgumentError(
                'ttl_out_of_bounds',
                `Branch TTL is out of bounds: ${safeServiceMessage(reason, 'invalid TTL')}`
            )
        }
        if (issue === 'name_invalid' || issue === 'database_name_unsafe') {
            return new RuntimeAppG03InvalidArgumentError(
                'name_invalid',
                'Branch name is invalid'
            )
        }
        if (
            issue === 'source_input_conflict' ||
            issue === 'pitr_target_missing' ||
            issue === 'pitr_unavailable' ||
            issue === 'pitr_target_out_of_window'
        ) {
            return new RuntimeAppG03PreconditionError(
                issue === 'source_input_conflict'
                    ? 'branch_source_unsupported'
                    : issue,
                safeServiceMessage(reason, 'Branch source is not supported')
            )
        }
        if (issue !== null) {
            return new RuntimeAppG03PreconditionError(
                issue,
                safeServiceMessage(reason, 'Database branch creation failed')
            )
        }
        return new RuntimeAppG03PreconditionError(
            'branch_create_failed',
            safeServiceMessage(reason, 'Database branch creation failed')
        )
    }
    if (error instanceof RuntimeConflict) {
        const reason = error.reason
        const issue = extractBranchIssueCode(reason)
        if (issue === 'branch_limit_reached') {
            return new RuntimeAppG03QuotaExceededError(
                'quota_exceeded',
                'Database branch quota exceeded for this workload',
                { limit: RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD }
            )
        }
        if (issue === 'name_conflict') {
            return new RuntimeAppG03ConflictError(
                'name_conflict',
                'A database branch with that name already exists on this source'
            )
        }
        if (issue === 'branch_not_ready') {
            return new RuntimeAppG03PreconditionError(
                'branch_not_ready',
                'Database branch is not ready'
            )
        }
        if (issue === 'branch_expired') {
            return new RuntimeAppG03PreconditionError(
                'branch_expired',
                'Database branch has expired'
            )
        }
        if (issue === 'branch_source_unsupported') {
            return new RuntimeAppG03PreconditionError(
                'branch_source_unsupported',
                'This database source cannot be branched'
            )
        }
        if (issue === 'engine_unsupported') {
            return new RuntimeAppG03PreconditionError(
                'engine_unsupported',
                'Database branching is not supported for this engine'
            )
        }
        if (issue !== null) {
            return new RuntimeAppG03PreconditionError(
                issue,
                safeServiceMessage(reason, 'Database branch creation failed')
            )
        }
        if (reason.startsWith('Failed to ')) {
            return new RuntimeAppG03UnavailableError(
                'database_store_unavailable',
                'The managed database store is unavailable'
            )
        }
        if (isProviderUnavailableReason(reason)) {
            return new RuntimeAppG03UnavailableError(
                'provider_unavailable',
                'The database provider is unavailable'
            )
        }
        return new RuntimeAppG03PreconditionError(
            'branch_create_failed',
            safeServiceMessage(reason, 'Database branch creation failed')
        )
    }
    return new RuntimeAppG03UnavailableError(
        'provider_unavailable',
        'The database provider is unavailable'
    )
}

function mapBranchDeleteFailure(error: unknown): RuntimeAppG03ServiceError {
    if (error instanceof RuntimeNotFound) {
        return new RuntimeAppG03NotFoundError(
            'branch_not_found',
            'Database branch not found'
        )
    }
    if (error instanceof RuntimeInvalid) {
        const issue = extractBranchIssueCode(error.reason)
        if (issue === 'engine_unsupported') {
            return new RuntimeAppG03PreconditionError(
                'engine_unsupported',
                'Database branching is not supported for this engine'
            )
        }
        if (issue === 'branch_not_ready' || issue === 'branch_expired') {
            return new RuntimeAppG03PreconditionError(
                issue,
                safeServiceMessage(
                    error.reason,
                    'Database branch could not be deleted in its current state'
                )
            )
        }
        return new RuntimeAppG03PreconditionError(
            'branch_delete_failed',
            safeServiceMessage(error.reason, 'Database branch deletion failed')
        )
    }
    if (error instanceof RuntimeConflict) {
        const reason = error.reason
        if (reason.startsWith('Failed to ')) {
            return new RuntimeAppG03UnavailableError(
                'database_store_unavailable',
                'The managed database store is unavailable'
            )
        }
        if (isProviderUnavailableReason(reason)) {
            return new RuntimeAppG03UnavailableError(
                'provider_unavailable',
                'The database provider is unavailable'
            )
        }
        if (/still creating|still restoring|still /i.test(reason)) {
            return new RuntimeAppG03PreconditionError(
                'branch_not_ready',
                'Database branch is not ready for deletion'
            )
        }
        if (
            /changed while it was being deleted|refusing to drop/i.test(reason)
        ) {
            return new RuntimeAppG03PreconditionError(
                'branch_delete_conflict',
                'Database branch could not be deleted in its current state'
            )
        }
        const issue = extractBranchIssueCode(reason)
        if (issue !== null) {
            return new RuntimeAppG03PreconditionError(
                issue,
                safeServiceMessage(reason, 'Database branch deletion failed')
            )
        }
        return new RuntimeAppG03PreconditionError(
            'branch_delete_failed',
            safeServiceMessage(reason, 'Database branch deletion failed')
        )
    }
    return new RuntimeAppG03UnavailableError(
        'provider_unavailable',
        'The database provider is unavailable'
    )
}

/**
 * Runtime-app databases service (G03): own managed-database bindings, the
 * password-free connection helper, credential rotation and workload-owned
 * ephemeral branch lifecycle with TTL/quota and audit rows. Secrets are never
 * selected, returned or audited.
 */
export class RuntimeAppDatabasesService extends Context.Service<
    RuntimeAppDatabasesService,
    RuntimeAppDatabasesServiceShape
>()('runtime/RuntimeAppDatabasesService') {
    static readonly live = class RuntimeAppDatabasesServiceImpl implements RuntimeAppDatabasesServiceShape {
        private readonly now: () => Date

        constructor(options: RuntimeAppDatabasesServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
        }

        private loadRows(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<
            WorkloadManagedDatabaseRow[],
            RuntimeAppG03ServiceError,
            RuntimeAppG03Repository
        > {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppG03Repository
                return yield* attemptStore(() =>
                    repository.managedDatabasesForWorkload(claims)
                )
            })
        }

        databasesList(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppDatabasesServiceShape['databasesList']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* this.loadRows(claims)
                const now = this.now()
                const databases = rows.map((row) =>
                    toRuntimeDatabaseBinding(row, claims, now)
                )
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    databases,
                    generatedAt: now.toISOString(),
                }
            })
        }

        connectionHelper(
            claims: WorkloadAssertionClaims,
            input: { readonly databaseId?: string | undefined }
        ): ReturnType<RuntimeAppDatabasesServiceShape['connectionHelper']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* this.loadRows(claims)
                const selection = selectWorkloadDatabase(
                    rows,
                    input.databaseId,
                    'database_not_bound'
                )
                const selectionFailure = selectionError(selection)
                if (selectionFailure !== null) {
                    return yield* Effect.fail(selectionFailure)
                }
                if (!selection.ok) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'database_not_bound',
                            'No managed database is bound to this workload'
                        )
                    )
                }
                const selected = selection.row
                const databases = yield* ManagedDatabaseService
                const helperResult = yield* captureResult(
                    databases.connectionHelper(selected.id)
                )
                if (Result.isFailure(helperResult)) {
                    return yield* Effect.fail(
                        mapConnectionHelperFailure(helperResult.failure)
                    )
                }
                const helper = helperResult.success
                const now = this.now()
                return {
                    databaseId: selected.id,
                    name: selected.name,
                    engine: selected.engine,
                    credentialRef: databaseCredentialRef(selected.id),
                    source: 'managed_database_binding',
                    helper: {
                        engine: helper.engine,
                        host: helper.host,
                        port: helper.port,
                        database: helper.database,
                        username: helper.username,
                        publicPort: helper.publicPort,
                        urlTemplate: helper.urlTemplate,
                        envSnippet: helper.envSnippet,
                        commands: helper.commands.map((command) => ({
                            id: command.id,
                            label: command.label,
                            command: command.command,
                        })),
                        note: helper.note,
                    },
                    generatedAt: now.toISOString(),
                }
            })
        }

        rotateCredentials(
            claims: WorkloadAssertionClaims,
            input: { readonly databaseId?: string | undefined }
        ): ReturnType<RuntimeAppDatabasesServiceShape['rotateCredentials']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG03Repository
                const now = this.now()
                const rows = yield* this.loadRows(claims)
                const selection = selectWorkloadDatabase(
                    rows,
                    input.databaseId,
                    'database_not_bound'
                )
                const selectionFailure = selectionError(selection)
                if (selectionFailure !== null) {
                    return yield* Effect.fail(selectionFailure)
                }
                if (!selection.ok) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'database_not_bound',
                            'No managed database is bound to this workload'
                        )
                    )
                }
                const selected = selection.row
                const failRotation = (
                    error: RuntimeAppG03ServiceError,
                    operationId: string | null = null
                ) =>
                    Effect.gen(function* () {
                        yield* recordRuntimeAppG03Audit(repository, {
                            claims,
                            action: 'database.rotate_credentials',
                            resourceType: 'managed_database',
                            resourceId: selected.id,
                            outcome: 'failed',
                            reason: error.reason,
                            metadata: {
                                databaseId: selected.id,
                                operationId,
                            },
                            createdAt: now,
                        })
                        return yield* Effect.fail(error)
                    })
                if (selected.engine === 'redis') {
                    return yield* failRotation(
                        new RuntimeAppG03PreconditionError(
                            'engine_unsupported',
                            'Credential rotation is not supported for this database engine'
                        )
                    )
                }
                const lifecycle = yield* ManagedDatabaseLifecycleService
                const operationResult = yield* captureResult(
                    lifecycle.rotateCredentials({
                        databaseId: selected.id,
                        actor: claims.sub,
                    })
                )
                if (Result.isFailure(operationResult)) {
                    const mapped = mapRotateFailure(operationResult.failure)
                    return yield* failRotation(mapped)
                }
                const operation = operationResult.success
                const operationId =
                    typeof operation.id === 'string' ? operation.id : null
                if (operation.status !== 'succeeded') {
                    return yield* failRotation(
                        new RuntimeAppG03PreconditionError(
                            'credential_rotation_failed',
                            'Credential rotation did not succeed'
                        ),
                        operationId
                    )
                }
                yield* recordRuntimeAppG03Audit(repository, {
                    claims,
                    action: 'database.rotate_credentials',
                    resourceType: 'managed_database',
                    resourceId: selected.id,
                    outcome: 'allowed',
                    metadata: {
                        databaseId: selected.id,
                        operationId,
                    },
                    createdAt: now,
                })
                return {
                    databaseId: selected.id,
                    engine: selected.engine,
                    rotated: true,
                    operationId,
                    operationStatus: operation.status,
                    rotatedAt: now.toISOString(),
                }
            })
        }

        branchesList(
            claims: WorkloadAssertionClaims,
            query: {
                readonly sourceDatabaseId?: string | undefined
                readonly status?: RuntimeDatabaseBranchStatus | undefined
                readonly limit?: number | undefined
            }
        ): ReturnType<RuntimeAppDatabasesServiceShape['branchesList']> {
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const limit = query.limit ?? 50
                if (
                    typeof limit !== 'number' ||
                    !Number.isInteger(limit) ||
                    limit < 1 ||
                    limit > 100
                ) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_limit',
                            'Branch list limit must be between 1 and 100'
                        )
                    )
                }
                const rows = yield* this.loadRows(claims)
                const selection = selectWorkloadDatabase(
                    rows,
                    query.sourceDatabaseId,
                    'database_not_found'
                )
                const selectionFailure = selectionError(selection)
                if (selectionFailure !== null) {
                    return yield* Effect.fail(selectionFailure)
                }
                if (!selection.ok) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'database_not_found',
                            'Managed database not found'
                        )
                    )
                }
                const source = selection.row
                const owner = workloadBranchOwner(claims)
                const store = yield* DatabaseBranchStore
                const ownedResult = yield* captureResult(
                    store.listOwnedBy(owner, 100)
                )
                if (Result.isFailure(ownedResult)) {
                    return yield* Effect.fail(
                        new RuntimeAppG03UnavailableError(
                            'database_store_unavailable',
                            'The managed database store is unavailable'
                        )
                    )
                }
                const matchingRows = ownedResult.success
                    .filter(
                        (row) =>
                            row.sourceDatabaseId === source.id &&
                            branchOwnedByWorkload(row.metadata, claims) &&
                            (query.status === undefined ||
                                row.status === query.status)
                    )
                    .slice(0, limit)
                const branchService = yield* DatabaseBranchService
                const branches: RuntimeDatabaseBranch[] = []
                for (const row of matchingRows) {
                    const viewResult = yield* captureResult(
                        branchService.get(row.id)
                    )
                    if (Result.isFailure(viewResult)) {
                        if (viewResult.failure instanceof RuntimeNotFound) {
                            continue
                        }
                        return yield* Effect.fail(
                            mapBranchReadFailure(viewResult.failure)
                        )
                    }
                    branches.push(
                        toContractBranch(viewResult.success, source, now)
                    )
                }
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    sourceDatabaseId: source.id,
                    branches,
                    generatedAt: now.toISOString(),
                }
            })
        }

        branchCreate(
            claims: WorkloadAssertionClaims,
            input: RuntimeDatabaseBranchCreateInput
        ): ReturnType<RuntimeAppDatabasesServiceShape['branchCreate']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG03Repository
                const now = this.now()
                const action = 'database.branch.create'
                const rows = yield* this.loadRows(claims)
                const selection = selectWorkloadDatabase(
                    rows,
                    input.sourceDatabaseId,
                    'database_not_found'
                )
                const selectionFailure = selectionError(selection)
                if (selectionFailure !== null) {
                    return yield* Effect.fail(selectionFailure)
                }
                if (!selection.ok) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'database_not_found',
                            'Managed database not found'
                        )
                    )
                }
                const source = selection.row
                const failCreate = (
                    error: RuntimeAppG03ServiceError,
                    metadata: Record<string, unknown>
                ) =>
                    Effect.gen(function* () {
                        yield* recordRuntimeAppG03Audit(repository, {
                            claims,
                            action,
                            resourceType: 'database_branch',
                            outcome: 'failed',
                            reason: error.reason,
                            metadata,
                            createdAt: now,
                        })
                        return yield* Effect.fail(error)
                    })
                const validation = validateWorkloadBranchCreate({
                    engine: source.engine,
                    mode: input.mode ?? 'live',
                    ttlSeconds: input.ttlSeconds,
                })
                if (!validation.ok) {
                    const error =
                        validation.code === 'precondition'
                            ? new RuntimeAppG03PreconditionError(
                                  validation.reason,
                                  validation.message
                              )
                            : new RuntimeAppG03InvalidArgumentError(
                                  validation.reason,
                                  validation.message
                              )
                    return yield* failCreate(error, {
                        sourceDatabaseId: source.id,
                        mode: input.mode ?? 'live',
                        ...(input.ttlSeconds === undefined
                            ? {}
                            : { ttlSeconds: input.ttlSeconds }),
                    })
                }
                const ttlSeconds = validation.ttlSeconds
                const parsed = runtimeDatabaseBranchCreateInputSchema.safeParse(
                    {
                        ...input,
                        mode: input.mode ?? 'live',
                    }
                )
                if (!parsed.success) {
                    return yield* failCreate(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_branch_input',
                            'Database branch input is invalid'
                        ),
                        {
                            sourceDatabaseId: source.id,
                            mode: input.mode ?? 'live',
                            ttlSeconds,
                        }
                    )
                }
                const body = parsed.data
                const mode = body.mode
                const auditMetadata = {
                    sourceDatabaseId: source.id,
                    ttlSeconds,
                    mode,
                }
                const owner = workloadBranchOwner(claims)
                const store = yield* DatabaseBranchStore
                const ownedResult = yield* captureResult(
                    store.listOwnedBy(owner, 100)
                )
                if (Result.isFailure(ownedResult)) {
                    return yield* failCreate(
                        new RuntimeAppG03UnavailableError(
                            'database_store_unavailable',
                            'The managed database store is unavailable'
                        ),
                        auditMetadata
                    )
                }
                const activeOwnCount = ownedResult.success.filter(
                    (row) =>
                        row.sourceDatabaseId === source.id &&
                        branchOwnedByWorkload(row.metadata, claims)
                ).length
                if (workloadBranchQuotaExceeded(activeOwnCount)) {
                    return yield* failCreate(
                        new RuntimeAppG03QuotaExceededError(
                            'quota_exceeded',
                            `Database branch quota of ${String(RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD)} exceeded for this workload`,
                            {
                                limit: RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD,
                                sourceDatabaseId: source.id,
                            }
                        ),
                        auditMetadata
                    )
                }
                const branchService = yield* DatabaseBranchService
                if (body.cloneOfBranchId !== undefined) {
                    const cloneResult = yield* captureResult(
                        branchService.get(body.cloneOfBranchId)
                    )
                    if (Result.isFailure(cloneResult)) {
                        if (cloneResult.failure instanceof RuntimeNotFound) {
                            return yield* failCreate(
                                new RuntimeAppG03NotFoundError(
                                    'branch_not_found',
                                    'Database branch not found'
                                ),
                                auditMetadata
                            )
                        }
                        return yield* failCreate(
                            mapBranchReadFailure(cloneResult.failure),
                            auditMetadata
                        )
                    }
                    const clone = cloneResult.success
                    if (
                        clone.projectId !== source.projectId ||
                        clone.sourceDatabaseId !== source.id ||
                        !branchOwnedByWorkload(clone.metadata, claims)
                    ) {
                        return yield* failCreate(
                            new RuntimeAppG03NotFoundError(
                                'branch_not_found',
                                'Database branch not found'
                            ),
                            auditMetadata
                        )
                    }
                }
                let pitrTargetAt: Date | undefined
                if (body.pitrTargetAt !== undefined) {
                    const parsedDate = new Date(body.pitrTargetAt)
                    if (!Number.isFinite(parsedDate.getTime())) {
                        return yield* failCreate(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_branch_input',
                                'pitrTargetAt must be an ISO timestamp'
                            ),
                            auditMetadata
                        )
                    }
                    pitrTargetAt = parsedDate
                }
                const createdResult = yield* captureResult(
                    branchService.create({
                        projectId: source.projectId,
                        sourceDatabaseId: source.id,
                        name: body.name,
                        mode,
                        ttlSeconds,
                        ...(body.backupExecutionId === undefined
                            ? {}
                            : { backupExecutionId: body.backupExecutionId }),
                        ...(pitrTargetAt === undefined ? {} : { pitrTargetAt }),
                        ...(body.cloneOfBranchId === undefined
                            ? {}
                            : { cloneOfBranchId: body.cloneOfBranchId }),
                        createdBy: claims.sub,
                        metadata: {
                            owner,
                            serviceId: claims.serviceId,
                            deploymentId: claims.deploymentId,
                        },
                    })
                )
                if (Result.isFailure(createdResult)) {
                    const error = parsedCreateFailure(createdResult.failure)
                    return yield* failCreate(error, auditMetadata)
                }
                const branch = toContractBranch(
                    createdResult.success,
                    source,
                    now
                )
                yield* recordRuntimeAppG03Audit(repository, {
                    claims,
                    action,
                    resourceType: 'database_branch',
                    resourceId: branch.id,
                    outcome: 'allowed',
                    metadata: {
                        branchId: branch.id,
                        sourceDatabaseId: source.id,
                        ttlSeconds,
                        mode,
                    },
                    createdAt: now,
                })
                return branch
            })
        }

        branchDelete(
            claims: WorkloadAssertionClaims,
            branchId: string
        ): ReturnType<RuntimeAppDatabasesServiceShape['branchDelete']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG03Repository
                const now = this.now()
                const action = 'database.branch.delete'
                const failDelete = (
                    error: RuntimeAppG03ServiceError,
                    metadata: Record<string, unknown>
                ) =>
                    Effect.gen(function* () {
                        yield* recordRuntimeAppG03Audit(repository, {
                            claims,
                            action,
                            resourceType: 'database_branch',
                            resourceId: branchId,
                            outcome: 'failed',
                            reason: error.reason,
                            metadata,
                            createdAt: now,
                        })
                        return yield* Effect.fail(error)
                    })
                const store = yield* DatabaseBranchStore
                const branchResult = yield* captureResult(
                    store.findById(branchId)
                )
                if (Result.isFailure(branchResult)) {
                    return yield* failDelete(
                        new RuntimeAppG03UnavailableError(
                            'database_store_unavailable',
                            'The managed database store is unavailable'
                        ),
                        { branchId }
                    )
                }
                const branch = branchResult.success
                if (
                    branch === null ||
                    branch.deletedAt !== null ||
                    branch.status === 'deleted' ||
                    !branchOwnedByWorkload(branch.metadata, claims)
                ) {
                    return yield* failDelete(
                        new RuntimeAppG03NotFoundError(
                            'branch_not_found',
                            'Database branch not found'
                        ),
                        { branchId }
                    )
                }
                const rows = yield* this.loadRows(claims)
                const ownSource = rows.find(
                    (row) =>
                        row.id === branch.sourceDatabaseId &&
                        row.projectId === branch.projectId
                )
                if (ownSource === undefined) {
                    return yield* failDelete(
                        new RuntimeAppG03NotFoundError(
                            'branch_not_found',
                            'Database branch not found'
                        ),
                        { branchId }
                    )
                }
                const branchService = yield* DatabaseBranchService
                const removedResult = yield* captureResult(
                    branchService.remove(branchId)
                )
                if (Result.isFailure(removedResult)) {
                    const error = parsedDeleteFailure(removedResult.failure)
                    return yield* failDelete(error, { branchId })
                }
                const removed = removedResult.success
                if (removed.success !== true) {
                    return yield* failDelete(
                        new RuntimeAppG03UnavailableError(
                            'provider_unavailable',
                            'Database branch deletion did not complete'
                        ),
                        { branchId }
                    )
                }
                const message =
                    typeof removed.message === 'string' &&
                    removed.message.trim() !== ''
                        ? safeServiceMessage(
                              removed.message,
                              'Database branch deleted'
                          )
                        : 'Database branch deleted'
                yield* recordRuntimeAppG03Audit(repository, {
                    claims,
                    action,
                    resourceType: 'database_branch',
                    resourceId: branchId,
                    outcome: 'allowed',
                    metadata: { branchId },
                    createdAt: now,
                })
                return {
                    deleted: true,
                    branchId,
                    message,
                }
            })
        }

        expireWorkloadBranches(
            claims: WorkloadAssertionClaims,
            input: {
                readonly sourceDatabaseId?: string | undefined
                readonly now?: Date | undefined
            } = {}
        ): ReturnType<
            RuntimeAppDatabasesServiceShape['expireWorkloadBranches']
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* this.loadRows(claims)
                const selection = selectWorkloadDatabase(
                    rows,
                    input.sourceDatabaseId,
                    'database_not_found'
                )
                const selectionFailure = selectionError(selection)
                if (selectionFailure !== null) {
                    return yield* Effect.fail(selectionFailure)
                }
                if (!selection.ok) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'database_not_found',
                            'Managed database not found'
                        )
                    )
                }
                const source = selection.row
                const branchService = yield* DatabaseBranchService
                return yield* branchService
                    .expireDue({
                        now: input.now ?? this.now(),
                        sourceDatabaseId: source.id,
                    })
                    .pipe(Effect.mapError(mapBranchReadFailure))
            })
        }
    }
}

function parsedCreateFailure(error: unknown): RuntimeAppG03ServiceError {
    return mapBranchCreateFailure(error)
}

function parsedDeleteFailure(error: unknown): RuntimeAppG03ServiceError {
    return mapBranchDeleteFailure(error)
}
