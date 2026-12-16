import { randomUUID } from 'node:crypto'

import { Context, Effect, Option, Result } from 'effect'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import type {
    DatabaseBackupDrillOutcome,
    DatabaseBackupDrillResult,
    DatabaseBackupExecutionDetail,
} from '@deployer/runtime-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { DatabaseBackupDestinationNotConfigured } from '../../backup/backup-destination.error'
import { loadVerifiedBackupArtifact } from '../../backup/backup-artifact'
import { openBackup } from '../../backup/backup.rules'
import {
    managedDatabaseDrillDatabase,
    managedDatabaseDrillRefusal,
    parseManagedDatabaseDrillProbe,
    planManagedDatabaseDrill,
    safeManagedDatabaseDrillError,
    type ManagedDatabaseDrillEngine,
} from '../../managed-database-drill/managed-database-drill.rules'
import { DatabaseOperationStore } from '../../repositories/database-operation.repository'
import { ManagedDatabaseStore } from '../../repositories/managed-database.repository'

import { requireDatabaseBackupRoot } from '../database-backup.service'
import { ManagedDatabaseService } from '../managed-database/managed-database.service'

export type DatabaseBackupDrillServiceShape = DatabaseBackupDrillServiceImpl

/** A schedule that re-drills the newest artifact once a day; the sweep runs every six hours. */
const DRILL_INTERVAL_MS = 24 * 60 * 60 * 1000

export type DatabaseBackupDrillServiceOptions = {
    /** Overridable in a spec; defaults to the required `DATABASE_BACKUP_DIR`. */
    readonly root?: string
    readonly now?: () => Date
    readonly generateToken?: () => string
}

function reasonOf(cause: unknown): string {
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'reason' in cause &&
        typeof cause.reason === 'string'
    ) {
        return cause.reason
    }
    return cause instanceof Error ? cause.message : String(cause)
}

/**
 * Verified restore drills for managed-database backups (FEAT-012).
 *
 * The backup service records a SHA-256 of the sealed artifact and nothing ever
 * read it back. A drill is that read: the artifact is loaded from disk, its
 * checksum is compared with the row, it is decrypted with the node's platform
 * secret, restored into a generated scratch database on the SAME managed
 * database task, probed for tables and rows, and dropped again. The live
 * database is never opened.
 *
 * Every outcome is recorded on the execution row before the caller sees it, so
 * the history shows a failed drill (a corrupt artifact, a missing key, a failed
 * restore) instead of only a failed request.
 */
const DRILL_LEASE_TTL_MS = 30 * 60 * 1_000

export class DatabaseBackupDrillServiceImpl {
    private readonly root: string | undefined
    private readonly now: () => Date
    private readonly generateToken: () => string
    /**
     * Local fallback when no DatabaseOperationStore is provided (unit tests);
     * production/DI always acquires the durable cross-replica drill lease in
     * `database_operations` (see `acquireDrillLease`).
     */
    private readonly localInFlight = new Set<string>()

    constructor(options: DatabaseBackupDrillServiceOptions = {}) {
        this.root = options.root
        this.now = options.now ?? (() => new Date())
        this.generateToken =
            options.generateToken ??
            (() => randomUUID().replaceAll('-', '').slice(0, 16))
    }

    /**
     * Drill one artifact, or the newest successful one when `executionId` is
     * omitted. The execution row is updated with the result; a failed drill
     * fails the call with the same sentence the row carries.
     */
    drillBackup(input: {
        readonly databaseId: string
        readonly executionId?: string | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const database = yield* store.findById(input.databaseId)
            if (database === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${input.databaseId}" was not found`,
                    })
                )
            }
            const engineRefusal = managedDatabaseDrillRefusal(database.engine)
            if (engineRefusal !== null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: engineRefusal.reason })
                )
            }
            const root =
                this.root ??
                (yield* Effect.try({
                    try: () => requireDatabaseBackupRoot(),
                    catch: (cause) =>
                        cause instanceof DatabaseBackupDestinationNotConfigured
                            ? cause
                            : new RuntimeConflict({
                                  reason: `The backup destination is unavailable: ${reasonOf(cause)}`,
                              }),
                }))
            const optionalOperations = yield* Effect.serviceOption(
                DatabaseOperationStore
            )
            let operationId: string | null = null
            let owner: string | null = null
            if (!Option.isNone(optionalOperations)) {
                const operations = optionalOperations.value
                owner = `drill:${randomUUID()}`
                const claimed = yield* operations
                    .acquireDrillLease({
                        databaseId: database.id,
                        projectId: database.projectId,
                        serviceId: database.serviceId,
                        databaseName: database.name,
                        params: {
                            ...(input.executionId === undefined
                                ? {}
                                : { executionId: input.executionId }),
                        },
                        owner,
                        ttlMs: DRILL_LEASE_TTL_MS,
                        now: this.now(),
                    })
                    .pipe(Effect.result)
                if (Result.isFailure(claimed) || claimed.success === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `A restore drill for database "${input.databaseId}" is already running`,
                        })
                    )
                }
                operationId = claimed.success.id
            } else {
                if (this.localInFlight.has(database.id)) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `A restore drill for database "${input.databaseId}" is already running`,
                        })
                    )
                }
                this.localInFlight.add(database.id)
            }
            const outcome = yield* Effect.gen({ self: this }, function* () {
                const execution =
                    input.executionId === undefined
                        ? yield* store.latestSucceededExecution(database.id)
                        : yield* store.findExecution(input.executionId)
                if (execution === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason:
                                input.executionId === undefined
                                    ? `Managed database "${database.name}" has no successful backup to drill`
                                    : `Backup execution "${input.executionId}" was not found`,
                        })
                    )
                }
                if (execution.databaseId !== database.id) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Backup execution "${execution.id}" does not belong to database "${database.name}"`,
                        })
                    )
                }
                if (execution.status !== 'succeeded') {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Backup execution "${execution.id}" is ${execution.status}; only a succeeded artifact can be drilled`,
                        })
                    )
                }
                const drill = yield* this.runDrill(database, execution, root)
                const updated = yield* store.recordDrill(execution.id, drill)
                if (drill.status === 'failed') {
                    return yield* Effect.fail(
                        new RuntimeConflict({ reason: drill.message })
                    )
                }
                return {
                    execution: updated,
                    drill,
                    message: drill.message,
                } satisfies DatabaseBackupDrillOutcome
            }).pipe(Effect.result)
            if (operationId !== null && !Option.isNone(optionalOperations)) {
                const operations = optionalOperations.value
                if (Result.isSuccess(outcome)) {
                    yield* operations
                        .succeed(operationId, {
                            executionId: outcome.success.execution.id,
                            status: outcome.success.drill.status,
                        })
                        .pipe(Effect.ignore)
                } else {
                    yield* operations
                        .fail(
                            operationId,
                            'backup_failed',
                            reasonOf(outcome.failure)
                        )
                        .pipe(Effect.ignore)
                }
            }
            if (owner === null) {
                this.localInFlight.delete(database.id)
            }
            if (Result.isFailure(outcome)) {
                return yield* Effect.fail(outcome.failure)
            }
            return outcome.success
        })
    }

    /**
     * The scheduler's sweep: drill the newest artifact of each database whose
     * last drill is missing or older than the interval. One broken database
     * never stalls the others.
     */
    runDueDrills() {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const candidates = yield* store.drillCandidates()
            const cutoff = this.now().getTime() - DRILL_INTERVAL_MS
            let drilled = 0
            for (const candidate of candidates) {
                if (!this.isDue(candidate, cutoff)) continue
                // A stopped database cannot restore into a scratch schema.
                // Leave the artifact undrilled rather than recording a failure
                // that says the backup is bad when the server is simply down.
                const database = yield* store.findById(candidate.databaseId)
                if (database?.status !== 'running') {
                    continue
                }
                const result = yield* this.drillBackup({
                    databaseId: candidate.databaseId,
                    executionId: candidate.id,
                }).pipe(Effect.result)
                if (Result.isSuccess(result)) {
                    drilled += 1
                } else {
                    yield* Effect.logWarning(
                        `backup drill for database ${candidate.databaseId} failed: ${reasonOf(result.failure)}`
                    )
                }
            }
            return drilled
        })
    }

    private isDue(
        execution: DatabaseBackupExecutionDetail,
        cutoff: number
    ): boolean {
        if (execution.lastDrill === null) return true
        const finished = Date.parse(execution.lastDrill.finishedAt)
        return Number.isNaN(finished) || finished <= cutoff
    }

    /** Run the drill and return its result; NEVER throws for a failed drill. */
    private runDrill(
        database: ManagedDatabase,
        execution: DatabaseBackupExecutionDetail,
        root: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const startedAt = this.now()
            const startedMs = startedAt.getTime()
            const scratch = managedDatabaseDrillDatabase(this.generateToken())
            const observed: {
                artifactSource?: 'local' | 'primary' | 'secondary'
                remoteVerified?: boolean | null
            } = {}

            const outcome = yield* this.attemptDrill({
                database,
                execution,
                scratch,
                observed,
                root,
            }).pipe(Effect.result)

            const finishedAt = this.now()
            const probe = Result.isSuccess(outcome) ? outcome.success : null
            const failure = Result.isFailure(outcome)
                ? reasonOf(outcome.failure)
                : null
            const remoteVerified =
                observed.remoteVerified === undefined
                    ? null
                    : observed.remoteVerified
            const drill: DatabaseBackupDrillResult = {
                status: failure === null ? 'passed' : 'failed',
                kind: 'database',
                startedAt: startedAt.toISOString(),
                finishedAt: finishedAt.toISOString(),
                durationMs: Math.max(0, finishedAt.getTime() - startedMs),
                scratchName: scratch,
                tableCount: probe?.tableCount ?? null,
                rowCount: probe?.rowCount ?? null,
                ...(observed.artifactSource === undefined
                    ? {}
                    : { artifactSource: observed.artifactSource }),
                remoteVerified,
                message:
                    failure === null
                        ? `Restore drill passed: artifact ${execution.id} was restored into scratch database '${scratch}' (${String(probe?.tableCount ?? 0)} tables, ${String(probe?.rowCount ?? 0)} rows) and dropped again. The live database was not touched. Verified artifact source: ${observed.artifactSource ?? 'local'}${remoteVerified === true ? ' (offsite copy verified)' : ''}.`
                        : `Restore drill failed for artifact ${execution.id}: ${failure}`,
            }
            return drill
        })
    }

    private attemptDrill(input: {
        readonly database: ManagedDatabase
        readonly execution: DatabaseBackupExecutionDetail
        readonly scratch: string
        readonly observed: {
            artifactSource?: 'local' | 'primary' | 'secondary'
            remoteVerified?: boolean | null
        }
        readonly root: string
    }) {
        return Effect.gen({ self: this }, function* () {
            const recorded = input.execution.checksum
            if (recorded === null) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: 'The execution row has no recorded checksum; the artifact cannot be verified',
                    })
                )
            }

            const loaded = yield* loadVerifiedBackupArtifact({
                root: input.root,
                execution: input.execution,
                verifyRemoteWhenLocalPresent: true,
            }).pipe(Effect.result)
            if (Result.isFailure(loaded)) {
                input.observed.artifactSource = loaded.failure.artifactSource
                input.observed.remoteVerified = loaded.failure.remoteVerified
                return yield* Effect.fail(
                    new RuntimeConflict({ reason: loaded.failure.reason })
                )
            }
            input.observed.artifactSource = loaded.success.source
            input.observed.remoteVerified = loaded.success.remoteVerified
            const sealed = loaded.success.bytes

            const secretService = yield* PlatformSecret
            const secret = yield* secretService.get().pipe(
                Effect.mapError(
                    (cause) =>
                        new RuntimeConflict({
                            reason: `The platform secret is unavailable: ${reasonOf(cause)}`,
                        })
                )
            )
            if (secret === null || secret.length === 0) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: 'The platform secret is unavailable; the artifact cannot be decrypted for a drill',
                    })
                )
            }
            const plaintext = yield* Effect.try({
                try: () => openBackup(sealed, secret),
                catch: (cause) =>
                    new RuntimeConflict({
                        reason: `The artifact could not be decrypted: ${reasonOf(cause)}`,
                    }),
            })

            const plan = planManagedDatabaseDrill({
                engine: input.database.engine,
                scratch: input.scratch,
                databaseName: input.database.databaseName,
                dumpBase64: plaintext.toString('base64'),
            })
            if (!plan.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: plan.reason })
                )
            }

            const engine = input.database.engine as ManagedDatabaseDrillEngine
            const docker = yield* DockerEngine
            const databases = yield* ManagedDatabaseService
            const { containerId } = yield* databases.findRunningContainer(
                input.database.id
            )

            const store = yield* ManagedDatabaseStore
            const credentials = yield* store.findCredentials(input.database.id)
            const password = credentials?.password ?? ''

            const runOnly = (
                steps: readonly {
                    readonly id: string
                    readonly cmd: readonly string[]
                    readonly input?: string
                }[]
            ) =>
                Effect.gen(function* () {
                    let probe: { tableCount: number; rowCount: number } | null =
                        null
                    for (const step of steps) {
                        const result = yield* docker.exec
                            .run(containerId, [...step.cmd], step.input)
                            .pipe(
                                Effect.mapError(
                                    (cause) =>
                                        new RuntimeConflict({
                                            reason: `The ${step.id} step failed: ${safeManagedDatabaseDrillError(reasonOf(cause), password)}`,
                                        })
                                )
                            )
                        if (step.id !== 'probe') continue
                        probe = parseManagedDatabaseDrillProbe(
                            engine,
                            result.output
                        )
                        if (probe === null) {
                            return yield* Effect.fail(
                                new RuntimeConflict({
                                    reason: `The probe returned an unexpected result: ${safeManagedDatabaseDrillError(result.output, password)}`,
                                })
                            )
                        }
                    }
                    return probe
                })

            const drop = plan.steps.find((step) => step.id === 'drop')
            const body = plan.steps.filter((step) => step.id !== 'drop')
            const attempt = runOnly(body).pipe(
                Effect.ensuring(
                    drop === undefined
                        ? Effect.void
                        : docker.exec
                              .run(containerId, [...drop.cmd])
                              .pipe(Effect.ignore)
                )
            )
            const probe = yield* attempt
            if (probe === null) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: 'The probe returned no row counts',
                    })
                )
            }
            return probe
        })
    }
}

export class DatabaseBackupDrillService extends Context.Service<
    DatabaseBackupDrillService,
    DatabaseBackupDrillServiceShape
>()('runtime/DatabaseBackupDrillService') {
    static readonly live = DatabaseBackupDrillServiceImpl
}

/** The interval sweeper; a failed sweep is logged and retried, never fatal. */
export class DatabaseBackupDrillScheduler extends Context.Service<
    DatabaseBackupDrillScheduler,
    { readonly run: () => Effect.Effect<void> }
>()('runtime/DatabaseBackupDrillScheduler') {
    static readonly live = {
        run: () =>
            Effect.gen(function* () {
                const drills = yield* DatabaseBackupDrillService
                yield* Effect.sleep('6 hours')
                yield* drills.runDueDrills()
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `backup drill sweep failed: ${String(cause)}`
                    )
                ),
                Effect.forever,
                Effect.asVoid
            ),
    }
}
