import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { Context, Effect, Result } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import type {
    DatabaseBranch,
    DatabaseBranchCloneInput,
    DatabaseBranchMode,
    DatabaseBranchStatus,
} from '@deployer/runtime-contracts/modules/database/branching'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import {
    backupChecksum,
    openBackup,
} from '../../../database/backup/backup.rules'
import { managedDatabaseTargetServiceName } from '../../../database/managed-database/managed-database.rules'
import { ManagedDatabaseStore } from '../../../database/repositories/managed-database.repository'
import { requireDatabaseBackupRoot } from '../../../database/services/database-backup.service'
import { ManagedDatabaseService } from '../../../database/services/managed-database/managed-database.service'
import { PitrService } from '../../../database/services/pitr/pitr.service'
import {
    assertCloneSource,
    assertBranchEngine,
    assertBranchTransition,
    branchBackupRestoreCommand,
    branchCreateCommand,
    branchDatabaseNameMatchesRow,
    branchDropCommand,
    branchLiveCopyCommand,
    branchVerifyCommand,
    isBranchUsable,
    parseBranchDatabaseSize,
    planDatabaseBranch,
    safeBranchError,
    type BranchArtifactRef,
    type BranchBackupArtifact,
    type BranchIssue,
    type BranchPitrWindow,
    type DatabaseBranchPlan,
} from '../branch.rules'
import {
    DatabaseBranchStore,
    type DatabaseBranchRow,
} from '../repositories/database-branch.repository'

export type DatabaseBranchServiceShape = DatabaseBranchServiceImpl

export type CreateDatabaseBranchInput = {
    readonly projectId: string
    readonly sourceDatabaseId: string
    readonly name: string
    readonly mode: DatabaseBranchMode
    readonly ttlSeconds?: number | undefined
    readonly backupExecutionId?: string | undefined
    readonly pitrTargetAt?: Date | undefined
    readonly cloneOfBranchId?: string | undefined
    readonly createdBy: string
    /** Ownership only (`owner`, `preview`, `cloneOfBranchId`); never a secret. */
    readonly metadata?: Record<string, string | boolean> | undefined
}

export type DatabaseBranchServiceOptions = {
    /** Injectable for tests; the service never reads the wall clock in a rule. */
    readonly now?: (() => Date) | undefined
    /** Overridable in a spec; defaults to the backup service's own root. */
    readonly root?: string | undefined
}

function reasonOf(cause: unknown): string {
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'reason' in cause &&
        typeof (cause as { reason?: unknown }).reason === 'string'
    ) {
        return (cause as { reason: string }).reason
    }
    return cause instanceof Error ? cause.message : String(cause)
}

function issueError(issue: BranchIssue) {
    const reason = `${issue.code}: ${issue.detail}`
    switch (issue.code) {
        case 'name_conflict':
        case 'branch_limit_reached':
        case 'branch_not_ready':
        case 'branch_expired':
        case 'backup_not_restorable':
            return new RuntimeConflict({ reason })
        default:
            return new RuntimeInvalid({ reason })
    }
}

const RESERVED_METADATA_KEY = /(password|passwd|secret|token|credential)/i

function metadataOwner(
    metadata: Record<string, unknown> | null | undefined
): string | null {
    const owner = metadata?.owner
    return typeof owner === 'string' && owner.length > 0 ? owner : null
}

function buildMetadata(
    input: Record<string, string | boolean> | undefined,
    cloneOfBranchId: string | null
): Record<string, string | boolean | null> | null {
    const out: Record<string, string | boolean | null> = {}
    for (const [key, value] of Object.entries(input ?? {})) {
        if (RESERVED_METADATA_KEY.test(key)) continue
        if (typeof value === 'string' && value.length <= 200) out[key] = value
        else if (typeof value === 'boolean') out[key] = value
    }
    if (cloneOfBranchId !== null) out.cloneOfBranchId = cloneOfBranchId
    return Object.keys(out).length === 0 ? null : out
}

function storedMetadata(
    metadata: Record<string, unknown> | null
): Record<string, string | number | boolean | null> | null {
    if (metadata === null) return null
    const out: Record<string, string | number | boolean | null> = {}
    for (const [key, value] of Object.entries(metadata)) {
        if (RESERVED_METADATA_KEY.test(key)) continue
        if (
            typeof value === 'string' ||
            typeof value === 'boolean' ||
            (typeof value === 'number' && Number.isFinite(value)) ||
            value === null
        ) {
            out[key] = value
        }
    }
    return Object.keys(out).length === 0 ? null : out
}

function toArtifact(
    execution: {
        readonly id: string
        readonly databaseId: string
        readonly status: 'running' | 'succeeded' | 'failed'
        readonly storageKey: string | null
        readonly checksum: string | null
    } | null
): BranchBackupArtifact | null {
    if (execution === null) return null
    return {
        id: execution.id,
        databaseId: execution.databaseId,
        status: execution.status,
        storageKey: execution.storageKey,
        checksum: execution.checksum,
    }
}

/**
 * B06 — managed-database branching.
 *
 * A branch is a REAL logical database on the source managed Postgres instance:
 * `live` dumps the source and restores it into the new database, `backup`
 * decrypts one completed artifact and restores it, `clone` dumps another branch.
 * The row moves `creating → restoring → ready | failed`; `ready` is written only
 * after the restore command exits 0 and {@link branchVerifyCommand} confirms the
 * database exists and answers a query. Every failure keeps the sentence on the
 * row, and every drop re-derives the database name from the row before it emits
 * `DROP DATABASE`.
 *
 * The service never selects or returns the managed database's password. `get`
 * exposes a connection REF (host, port, database, username) only.
 */
export class DatabaseBranchServiceImpl {
    private readonly now: () => Date
    private readonly root: string | undefined

    constructor(options: DatabaseBranchServiceOptions = {}) {
        this.now = options.now ?? (() => new Date())
        this.root = options.root
    }

    list(input: {
        readonly projectId?: string | undefined
        readonly sourceDatabaseId?: string | undefined
        readonly status?: DatabaseBranchStatus | undefined
        readonly includeDeleted: boolean
        readonly limit: number
    }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* DatabaseBranchStore
            const rows = yield* store.list(input)
            return { data: rows.map((row) => this.toView(row)) }
        })
    }

    listForSource(
        sourceDatabaseId: string,
        input: {
            readonly status?: DatabaseBranchStatus | undefined
            readonly limit: number
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* DatabaseBranchStore
            const rows = yield* store.list({
                sourceDatabaseId,
                status: input.status,
                includeDeleted: false,
                limit: input.limit,
            })
            return { data: rows.map((row) => this.toView(row)) }
        })
    }

    /** The stored row as a view; no connection REF. */
    findById(branchId: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* DatabaseBranchStore
            const row = yield* store.findById(branchId)
            if (row === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Database branch "${branchId}" was not found`,
                    })
                )
            }
            return this.toView(row)
        })
    }

    /** The detail read; a connection REF is added only for a usable branch. */
    get(branchId: string) {
        return Effect.gen({ self: this }, function* () {
            const view = yield* this.findById(branchId)
            const databases = yield* ManagedDatabaseService
            const source = yield* databases
                .findById(view.sourceDatabaseId)
                .pipe(Effect.catch(() => Effect.succeed(null)))
            return {
                ...view,
                connection:
                    source === null ? null : this.connection(view, source),
            }
        })
    }

    /**
     * Create a branch. Validation refusals (engine, quota, TTL, missing
     * artifact, PITR unsupported) fail before a row exists. A restore that runs
     * and fails leaves a `failed` row with `lastError` and returns it, exactly
     * as a backup execution records its own failure.
     */
    create(input: CreateDatabaseBranchInput) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* DatabaseBranchStore
            const databases = yield* ManagedDatabaseService

            const source = yield* databases.findById(input.sourceDatabaseId)
            if (source.projectId !== input.projectId) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'The source database does not belong to the named project',
                    })
                )
            }

            // Refuse an unsupported engine before any PITR read or command runs.
            const engine = assertBranchEngine(source.engine)
            if (!engine.ok) {
                return yield* Effect.fail(issueError(engine.issue))
            }

            const activeBranches = yield* store.countActiveBySource(source.id)

            const clone =
                input.cloneOfBranchId === undefined
                    ? null
                    : yield* store.findById(input.cloneOfBranchId)
            if (input.cloneOfBranchId !== undefined) {
                if (clone === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Database branch "${input.cloneOfBranchId}" was not found`,
                        })
                    )
                }
                if (
                    clone.projectId !== input.projectId ||
                    clone.sourceDatabaseId !== source.id
                ) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'A clone must branch from another branch of the same source database',
                        })
                    )
                }
            }

            let backup: BranchBackupArtifact | null = null
            if (input.mode === 'backup') {
                backup = yield* this.resolveBackup(input, source.id)
            }

            let pitr: BranchPitrWindow | undefined
            if (input.mode === 'pitr' && source.engine === 'postgres') {
                const pitrService = yield* PitrService
                const status = yield* pitrService.status(source.id)
                pitr = {
                    enabled: status.enabled,
                    recoverableFrom: status.recoverableFrom,
                    recoverableTo: status.recoverableTo,
                }
            }

            const planned = planDatabaseBranch({
                sourceDatabaseId: source.id,
                sourceName: source.name,
                sourceDatabaseName: source.databaseName,
                engine: source.engine,
                suffix: input.name,
                mode: input.mode,
                now: this.now(),
                activeBranches,
                ttlSeconds: input.ttlSeconds,
                backup,
                pitr,
                pitrTargetAt: input.pitrTargetAt,
                cloneSource:
                    clone === null
                        ? null
                        : {
                              branchId: clone.id,
                              name: clone.name,
                              databaseName: clone.databaseName,
                              status: clone.status as DatabaseBranchStatus,
                              expiresAt: clone.expiresAt,
                          },
            })
            if (!planned.ok) {
                return yield* Effect.fail(issueError(planned.issue))
            }

            const existing = yield* store.findBySourceAndName(
                source.id,
                planned.value.name
            )
            if (existing !== null) {
                const requestedOwner = metadataOwner(input.metadata)
                const existingOwner = metadataOwner(existing.metadata)
                // A preview re-provision is idempotent for its own run; another
                // owner hitting the same name is a real conflict.
                if (
                    requestedOwner !== null &&
                    requestedOwner === existingOwner
                ) {
                    return this.toView(existing)
                }
                return yield* Effect.fail(
                    issueError({
                        code: 'name_conflict',
                        detail: `Branch "${planned.value.name}" already exists on this source`,
                    })
                )
            }

            const row = yield* store.insert({
                projectId: input.projectId,
                sourceDatabaseId: source.id,
                name: planned.value.name,
                databaseName: planned.value.databaseName,
                engine: planned.value.engine,
                mode: planned.value.mode,
                status: 'creating',
                sourceBackupExecutionId:
                    planned.value.backupArtifact?.executionId ?? null,
                pitrTargetAt: planned.value.pitrTargetAt,
                expiresAt: planned.value.expiresAt,
                createdBy: input.createdBy,
                metadata: buildMetadata(
                    input.metadata,
                    planned.value.cloneOfBranchId
                ),
            })

            const restoring = yield* store.transition(
                row.id,
                'creating',
                'restoring'
            )
            if (restoring === null) {
                const current = yield* store.findById(row.id)
                return this.toView(current ?? row)
            }

            const container = yield* databases
                .findRunningContainer(source.id)
                .pipe(Effect.result)
            if (Result.isFailure(container)) {
                const failed = yield* store.transition(
                    row.id,
                    'restoring',
                    'failed',
                    { lastError: safeBranchError(reasonOf(container.failure)) }
                )
                return this.toView(failed ?? row)
            }

            const restored = yield* this.executeRestore(
                planned.value,
                container.success.containerId
            ).pipe(Effect.result)
            if (Result.isFailure(restored)) {
                // A failed restore owns a possibly partial database: remove it,
                // best effort, and record the failure instead of leaving an
                // empty database that looks usable.
                yield* this.dropDatabase(
                    container.success.containerId,
                    planned.value.databaseName,
                    planned.value.engine
                ).pipe(Effect.ignore)
                const failed = yield* store.transition(
                    row.id,
                    'restoring',
                    'failed',
                    { lastError: safeBranchError(reasonOf(restored.failure)) }
                )
                if (failed !== null) return this.toView(failed)
                const current = yield* store.findById(row.id)
                return this.toView(current ?? row)
            }

            const ready = yield* store.transition(
                row.id,
                'restoring',
                'ready',
                {
                    sizeBytes: restored.success.sizeBytes,
                    lastError: null,
                }
            )
            if (ready !== null) return this.toView(ready)
            // A preview teardown (or an operator) moved the row while the
            // restore ran; never overwrite that newer state with `ready`.
            // The database this restore created is not owned by the row any
            // more, so drop it instead of leaving an orphan.
            yield* this.dropDatabase(
                container.success.containerId,
                planned.value.databaseName,
                planned.value.engine
            ).pipe(Effect.ignore)
            const current = yield* store.findById(row.id)
            return this.toView(current ?? row)
        })
    }

    /**
     * Drop the branch database and mark the row deleted. Refuses a row whose
     * stored database name is not the one its branch name derives, so a manual
     * edit can never steer the DROP at another database.
     */
    remove(branchId: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* DatabaseBranchStore
            const row = yield* store.findById(branchId)
            if (row === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Database branch "${branchId}" was not found`,
                    })
                )
            }
            if (row.status === 'deleted') {
                return {
                    success: true as const,
                    message: `Branch "${row.name}" was already deleted`,
                    id: row.id,
                }
            }
            if (row.status === 'creating' || row.status === 'restoring') {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Branch "${row.name}" is still ${row.status}; wait for the restore to finish or fail before deleting it`,
                    })
                )
            }
            if (!branchDatabaseNameMatchesRow(row)) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Branch "${row.name}" does not own the database name recorded on its row; refusing to drop it`,
                    })
                )
            }

            const currentDbName = row.databaseName
            let current: DatabaseBranchRow = row
            if (row.status !== 'deleting') {
                const allowed = assertBranchTransition(
                    row.status as DatabaseBranchStatus,
                    'deleting'
                )
                if (!allowed.ok) {
                    return yield* Effect.fail(issueError(allowed.issue))
                }
                const moved = yield* store.transition(
                    row.id,
                    row.status as DatabaseBranchStatus,
                    'deleting',
                    { lastError: null }
                )
                if (moved === null) {
                    const reread = yield* store.findById(row.id)
                    if (reread?.status === 'deleted') {
                        return {
                            success: true as const,
                            message: `Branch "${row.name}" was already deleted`,
                            id: row.id,
                        }
                    }
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Branch "${row.name}" changed while it was being deleted; reload it and try again`,
                        })
                    )
                }
                current = moved
            }

            const dropped = yield* this.dropBranch(current).pipe(Effect.result)
            if (Result.isFailure(dropped)) {
                yield* store
                    .transition(row.id, 'deleting', 'failed', {
                        lastError: safeBranchError(reasonOf(dropped.failure)),
                    })
                    .pipe(Effect.ignore)
                return yield* Effect.fail(dropped.failure)
            }

            const deleted = yield* store.transition(
                row.id,
                'deleting',
                'deleted',
                { deletedAt: this.now(), lastError: null }
            )
            if (deleted === null) {
                const reread = yield* store.findById(row.id)
                if (reread?.status === 'deleted') {
                    return {
                        success: true as const,
                        message: `Branch "${row.name}" deleted`,
                        id: row.id,
                    }
                }
            }
            return {
                success: true as const,
                message: `Branch "${row.name}" deleted (database ${currentDbName})`,
                id: row.id,
            }
        })
    }

    /**
     * Drop every branch this owner created. Preview teardown calls this with
     * the run id; a branch owned by anyone else is never touched.
     */
    deleteOwnedBy(owner: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* DatabaseBranchStore
            const rows = yield* store.listOwnedBy(owner)
            let deleted = 0
            let failed = 0
            for (const row of rows) {
                if (row.status === 'deleted') continue
                const dropped = yield* this.dropBranch(row).pipe(Effect.result)
                if (Result.isFailure(dropped)) {
                    yield* store
                        .updateStatus(row.id, 'failed', {
                            lastError: safeBranchError(
                                reasonOf(dropped.failure)
                            ),
                        })
                        .pipe(Effect.ignore)
                    failed += 1
                } else {
                    yield* store
                        .updateStatus(row.id, 'deleted', {
                            deletedAt: this.now(),
                            lastError: null,
                        })
                        .pipe(Effect.ignore)
                    deleted += 1
                }
            }
            return { deleted, failed }
        })
    }

    /**
     * Expire due branches. Idempotent: a row already `expiring` is retried, a
     * row that cannot be dropped becomes `failed` with the reason and is not
     * reported as expired.
     */
    expireDue(input: {
        readonly now: Date
        readonly sourceDatabaseId?: string | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* DatabaseBranchStore
            const candidates = yield* store.expireCandidates(
                input.now,
                input.sourceDatabaseId
            )
            let expired = 0
            let failed = 0
            for (const candidate of candidates) {
                let current = candidate
                if (candidate.status !== 'expiring') {
                    const allowed = assertBranchTransition(
                        candidate.status as DatabaseBranchStatus,
                        'expiring'
                    )
                    if (!allowed.ok) continue
                    const claimed = yield* store.transition(
                        candidate.id,
                        'ready',
                        'expiring',
                        { lastError: null }
                    )
                    if (claimed === null) continue
                    current = claimed
                }
                const dropped = yield* this.dropBranch(current).pipe(
                    Effect.result
                )
                if (Result.isFailure(dropped)) {
                    yield* store
                        .transition(current.id, 'expiring', 'failed', {
                            lastError: safeBranchError(
                                reasonOf(dropped.failure)
                            ),
                        })
                        .pipe(Effect.ignore)
                    failed += 1
                } else {
                    const done = yield* store.transition(
                        current.id,
                        'expiring',
                        'expired',
                        { lastError: null }
                    )
                    if (done !== null) expired += 1
                }
            }
            return {
                sourceDatabaseId: input.sourceDatabaseId ?? null,
                checked: candidates.length,
                expired,
                failed,
            }
        })
    }

    /** A clone is a fresh live dump of another branch, with ownership metadata. */
    clone(
        branchId: string,
        input: DatabaseBranchCloneInput & {
            readonly createdBy: string
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* DatabaseBranchStore
            const parent = yield* store.findById(branchId)
            if (parent === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Database branch "${branchId}" was not found`,
                    })
                )
            }
            const clone = assertCloneSource(
                {
                    branchId: parent.id,
                    name: parent.name,
                    databaseName: parent.databaseName,
                    status: parent.status as DatabaseBranchStatus,
                    expiresAt: parent.expiresAt,
                },
                this.now()
            )
            if (!clone.ok) {
                return yield* Effect.fail(issueError(clone.issue))
            }
            return yield* this.create({
                projectId: parent.projectId,
                sourceDatabaseId: parent.sourceDatabaseId,
                name: input.name ?? `${parent.name}-copy`,
                mode: 'live',
                ttlSeconds: input.ttlSeconds,
                cloneOfBranchId: parent.id,
                createdBy: input.createdBy,
                metadata: { cloneOfBranchId: parent.id },
            })
        })
    }

    // ── internals ───────────────────────────────────────────────────────────

    private toView(row: DatabaseBranchRow): DatabaseBranch {
        const status = row.status as DatabaseBranchStatus
        const expiresAt = row.expiresAt ?? null
        return {
            id: row.id,
            projectId: row.projectId,
            sourceDatabaseId: row.sourceDatabaseId,
            name: row.name,
            databaseName: row.databaseName,
            engine: row.engine,
            mode: row.mode as DatabaseBranchMode,
            status,
            sourceBackupExecutionId: row.sourceBackupExecutionId ?? null,
            pitrTargetAt: row.pitrTargetAt ?? null,
            expiresAt,
            sizeBytes: row.sizeBytes ?? null,
            lastError: row.lastError ?? null,
            createdBy: row.createdBy ?? null,
            metadata: storedMetadata(row.metadata),
            usable: isBranchUsable({ status, expiresAt }, this.now()),
            connection: null,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            deletedAt: row.deletedAt ?? null,
        }
    }

    private connection(
        view: Pick<DatabaseBranch, 'usable' | 'databaseName'>,
        source: ManagedDatabase
    ): DatabaseBranch['connection'] {
        if (!view.usable) return null
        return {
            engine: source.engine,
            host: managedDatabaseTargetServiceName(source),
            port: source.port,
            database: view.databaseName,
            username: source.username,
        }
    }

    private resolveBackup(
        input: CreateDatabaseBranchInput,
        sourceDatabaseId: string
    ) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const execution =
                input.backupExecutionId === undefined
                    ? yield* store.latestSucceededExecution(sourceDatabaseId)
                    : yield* store.findExecution(input.backupExecutionId)
            if (input.backupExecutionId !== undefined && execution === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Backup execution "${input.backupExecutionId}" was not found`,
                    })
                )
            }
            return toArtifact(execution)
        })
    }

    private executeRestore(plan: DatabaseBranchPlan, containerId: string) {
        return Effect.gen({ self: this }, function* () {
            const docker = yield* DockerEngine
            const run = (
                label: string,
                cmd: readonly string[],
                input?: string
            ) => {
                return docker.exec.run(containerId, [...cmd], input).pipe(
                    Effect.mapError(
                        (cause) =>
                            new RuntimeConflict({
                                reason: `${label} failed: ${safeBranchError(
                                    reasonOf(cause)
                                )}`,
                            })
                    )
                )
            }

            const create = branchCreateCommand(plan.databaseName, plan.engine)
            yield* run('Creating the branch database', create.cmd, create.input)

            if (plan.sourceKind === 'backup') {
                const artifact = plan.backupArtifact
                if (artifact === null) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'The backup branch has no artifact to restore',
                        })
                    )
                }
                const plaintext = yield* this.readArtifact(artifact)
                yield* run(
                    'Restoring the backup artifact',
                    branchBackupRestoreCommand(plan.databaseName, {
                        engine: plan.engine,
                        sourceDatabaseName: plan.sourceDatabaseName,
                    }),
                    plaintext.toString('base64')
                )
            } else {
                const from =
                    plan.sourceKind === 'clone' &&
                    plan.copyFrom !== null &&
                    plan.copyFrom !== 'container-default'
                        ? plan.copyFrom
                        : 'container-default'
                yield* run(
                    'Copying the source database',
                    branchLiveCopyCommand(from, plan.databaseName, {
                        engine: plan.engine,
                        sourceDatabaseName: plan.sourceDatabaseName,
                    })
                )
            }

            const verified = yield* run(
                'Verifying the branch database',
                branchVerifyCommand(plan.databaseName, plan.engine)
            )
            return {
                sizeBytes: parseBranchDatabaseSize(verified.output),
            }
        })
    }

    /** Read, checksum and decrypt one artifact; never logs the plaintext. */
    private readArtifact(artifact: BranchArtifactRef) {
        return Effect.gen({ self: this }, function* () {
            const root =
                this.root ??
                (yield* Effect.try({
                    try: () => requireDatabaseBackupRoot(),
                    catch: (cause) =>
                        new RuntimeConflict({
                            reason: `The backup destination is not configured: ${safeBranchError(reasonOf(cause))}`,
                        }),
                }))
            const sealed = yield* fromAbortable(
                (signal) =>
                    readFile(join(root, artifact.storageKey), { signal }),
                (cause) =>
                    new RuntimeConflict({
                        reason: `The encrypted artifact could not be read: ${safeBranchError(
                            reasonOf(cause)
                        )}`,
                    })
            )
            const actual = backupChecksum(sealed)
            if (actual !== artifact.checksum) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `The artifact checksum does not match the recorded SHA-256 (recorded ${artifact.checksum}, found ${actual}); refusing to restore a corrupt archive`,
                    })
                )
            }
            const secretService = yield* PlatformSecret
            const secret = yield* secretService.get().pipe(
                Effect.mapError(
                    (cause) =>
                        new RuntimeConflict({
                            reason: `The platform secret is unavailable: ${safeBranchError(
                                reasonOf(cause)
                            )}`,
                        })
                )
            )
            if (secret === null || secret.length === 0) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: 'The platform secret is unavailable; the artifact cannot be decrypted',
                    })
                )
            }
            return yield* Effect.try({
                try: () => openBackup(sealed, secret),
                catch: (cause) =>
                    new RuntimeConflict({
                        reason: `The artifact could not be decrypted: ${safeBranchError(
                            reasonOf(cause)
                        )}`,
                    }),
            })
        })
    }

    private dropDatabase(
        containerId: string,
        databaseName: string,
        engine:
            'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis' = 'postgres'
    ) {
        return Effect.gen(function* () {
            const docker = yield* DockerEngine
            const drop = branchDropCommand(databaseName, engine)
            yield* docker.exec.run(containerId, [...drop.cmd], drop.input)
        })
    }

    /**
     * Resolve the source container and drop the row's own database. The name is
     * re-derived and checked here, not taken from the caller.
     */
    private dropBranch(row: DatabaseBranchRow) {
        return Effect.gen({ self: this }, function* () {
            if (!branchDatabaseNameMatchesRow(row)) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Branch "${row.name}" does not own the database name recorded on its row; refusing to drop it`,
                    })
                )
            }
            const databases = yield* ManagedDatabaseService
            const container = yield* databases.findRunningContainer(
                row.sourceDatabaseId
            )
            yield* this.dropDatabase(
                container.containerId,
                row.databaseName,
                row.engine
            )
        })
    }
}

export class DatabaseBranchService extends Context.Service<
    DatabaseBranchService,
    DatabaseBranchServiceShape
>()('runtime/DatabaseBranchService') {
    static readonly live = DatabaseBranchServiceImpl
}
